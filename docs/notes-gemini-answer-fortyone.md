> 第 41 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer41`，创建 2026-11-11 08:55:59，修改 08:56:11，id p313）。本条标题 `Answer41` 与轮次一致；同名的 p310 实为第 40 轮，已按正文分别归属。以下为正文忠实转录，代码块已还原，文字逐行未改。

# Answer41

## 1. Ingestion Validation Pipeline Before FFmpeg Execution

- Decision: Enforce a strict three-tier pre-validation gate in the upload route before passing any file to the worker: (1) verify magic bytes against a container header allowlist, (2) enforce raw byte size boundaries ($1\text{ MB} \le \text{size} \le 4\text{ GB}$), and (3) run an isolated, timeout-capped ffprobe process reading only container headers.

- The Verification Sequence:

- Magic Byte Check (Application Layer): Read the first 32 bytes of the uploaded stream. For MP4/MOV, assert bytes 4–8 match ftyp with an authorized brand (isom, mp42, qt , M4V ). For WebM/MKV, assert bytes 0–4 match 0x1A45DFA3 (EBML header). Reject everything else immediately with 422 Unprocessable Entity without saving to disk.

- Size Assertion: Reject inputs smaller than 1 MB (prevents dummy files and sub-second fragments) or larger than 4 GB (prevents disk exhaustion).

- Isolated ffprobe Header Inspection: Execute ffprobe inside a restricted child process with -analyzeduration 5M -probesize 10M -v error -show_format -show_streams -of json. If the process fails to parse the container within 5 seconds, terminate it and reject the upload.

- Reason: Attackers frequently disguise polyglot scripts, zip archives, or raw binary payloads using .mp4 extensions. Validating file signatures and probing container headers via read-only inspection stops non-video assets before they can exploit parser bugs in the heavier FFmpeg transcoding binary.

- Cost: $0 (~30 lines of TypeScript and $< 50\text{ ms}$ processing time per upload).

- Trigger for Revisiting: Users need to upload audio-only files (podcasts/music) or specialized non-standard container formats.

## 2. FFmpeg Privilege Boundary and Container Containment

- Decision: Run FFmpeg inside the worker container as an unprivileged user (UID 1000:1000, appuser), drop all Linux kernel capabilities (cap_drop: ALL), enable no-new-privileges: true, enforce a read-only root container filesystem (read_only: true), and pass a scrubbed environment that completely omits database credentials and signing keys.

- Reason: Media decoders are historically vulnerable to buffer overflows, integer overflows, and out-of-bounds reads. If an untrusted video payload achieves arbitrary code execution (RCE) via an FFmpeg vulnerability, strict sandboxing prevents lateral movement: the process cannot write to the system root, cannot install packages, cannot escalate privileges, cannot query PostgreSQL (since DATABASE_URL is stripped from FFmpeg's child process environment), and cannot reach external network interfaces if the worker container network is restricted.

- What a Malicious File Can Still Reach: It can read the specific input video file and write to or corrupt the designated /media/{videoId}/ output directory. It can consume the single CPU core up to its allotted quota until the process timeout kills it. It can read nothing else.

- Cost: $0 (Docker Compose security settings).

- Trigger for Revisiting: Moving to GPU-accelerated transcoding (e.g., NVIDIA NVENC or Intel VA-API) requiring access to /dev/dri host device nodes.

## 3. Resource Ceilings for a Single Transcode Job

- Decision: Bound the single FFmpeg child process using strict POSIX process limits and cgroup ceilings: CPU restricted to a single thread via -threads 1 and nice -n 19, virtual memory capped at 350 MB, file descriptors capped at 64, and process/thread count capped at 32.

- What the Kernel Does Upon Violation:

- Memory ($> 350\text{ MB}$): The Linux kernel OOM killer or setrlimit(RLIMIT_AS) immediately sends SIGKILL to the FFmpeg process.

- File Descriptors ($> 64$): The open() syscall fails with error code EMFILE ("Too many open files"); FFmpeg logs an I/O error and exits.

- Process / Fork Bombs ($> 32$): Any clone() or fork() syscall fails with EAGAIN ("Resource temporarily unavailable").

- CPU Saturation: The Completely Fair Scheduler (CFS) prioritizes Next.js and PostgreSQL over FFmpeg due to nice -n 19, ensuring web requests and video playback streams never stutter while transcoding is underway.

- Reason: On a 1-vCPU VPS with 1 GB of total physical RAM, an unconstrained transcode process will easily trigger system-wide kernel panics, crash PostgreSQL, and sever active SSH sessions.

- Cost: $0.

- Trigger for Revisiting: High-resolution 1080p 60fps files requiring more than 350 MB of memory for complex motion compensation reference buffers.

## 4. Job Timeouts, Output Ceilings, and Partial File Fate

- Decision: Enforce a hard process timeout calculated as: $$T_{\text{timeout}} = \max(60\text{ s},\; \text{duration} \times 1.5)$$ with an absolute maximum ceiling of 45 minutes. Cap output file sizes inside FFmpeg using the -fs 2500M flag (2.5 GB ceiling per rendition). If terminated, the parent worker traps the exit and immediately purges all partial output files.

- Fate of Partial Outputs When Killed:

- The worker process kills the FFmpeg process group via SIGKILL.

- The worker unlinks all intermediate files (720p.tmp.mp4, 480p.tmp.mp4, *.webp).

- The database record transitions from PROCESSING to FAILED with error_reason = 'TRANSCODE_TIMEOUT_OR_EXCEEDED_SIZE'.

- The scratch directory /media/{videoId}/ is left empty or removed completely; partial data is never served to clients.

- Reason: An attacker can craft infinite decoding loops or high-motion compression bombs that generate tens of gigabytes of output from tiny source files. Combining FFmpeg's internal -fs output cap with an external wall-clock timeout guarantees deterministic termination and prevents orphaned fragments from filling the VPS disk.

- Cost: $0 (~15 lines of Node.js child process wrapper code).

- Trigger for Revisiting: Platform policies expand to allow full-length movies (>2 hours), requiring proportional adjustments to the 45-minute timeout window.

## 5. Metadata Sanitization and Original Filename Isolation

- Decision: Strip all incoming container and stream metadata completely using -map_metadata -1, with an explicit exception preserving the display matrix for video orientation. Store the original user filename exclusively as an escaped UTF-8 string inside PostgreSQL's videos.title column.

- Metadata Breakdown:

- Fields Stripped: GPS coordinates, device serial numbers, camera model and firmware version, creation timestamps, author names, software strings, and arbitrary user tags.

- Fields Kept: Video stream display matrix and rotation flags (ensures vertical phone recordings do not render sideways on desktop), audio channel layout, and standard container timebase descriptors.

- Original Filename Storage: Never written to the filesystem. Stored solely in the database title column after being passed through a Zod schema that strips control characters and limits length to 100 characters.

- Reason: Modern mobile cameras embed high-precision EXIF and geolocation coordinates directly into MP4 containers. Stripping this metadata protects user privacy by default. Isolating the raw filename from the filesystem prevents path traversal attacks (../../) and null-byte injection exploits.

- Cost: $0.

- Trigger for Revisiting: Users request preserving custom chapter markers or multi-language audio track names.

## 6. Decompression Bombs and Refusal Thresholds

- Decision: Reject decompression and resolution bombs during the initial ffprobe inspection by enforcing hard limits on dimensions, duration, and stream counts:

- Dimensions: Maximum width $\le 3840$, maximum height $\le 2160$, total pixels per frame $\le 8,294,400$. Reject any non-standard video frame larger than 4K UHD.

- Duration: Minimum $1\text{ s}$, maximum $7,200\text{ s}$ (2 hours).

- Stream Counts: Exactly 1 video stream, $\le 2$ audio streams, exactly 0 data or attachment streams (embedded fonts, cover art images, or raw binary streams are rejected).

- Frame Rate: Maximum $\le 60\text{ fps}$ (rejects container timestamp bombs configured with 10,000 fps).

- Cost of Refusal: Negligible ($< 100\text{ ms}$ CPU time and $< 30\text{ MB}$ RAM to parse headers and exit).

- What a Bomb Costs if Allowed In: A single 16K image or a video declaring an uncompressed YUV color space can exhaust 1 GB of RAM within 200 ms, freezing the host kernel and forcing a hardware reboot.

- Cost: $0 (~20 lines of JSON validation logic in the probe parser).

- Trigger for Revisiting: Next-generation smartphone cameras make 8K recording a standard default.

## 7. Detecting Misbehavior vs. Normal Slowdown

- Decision: Monitor FFmpeg's progress stream (-progress pipe:1) for Frame Progression Stagnation: flag a job as misbehaving if the process consumes $> 80\%$ CPU but advances the processed frame counter (frame=N) by zero frames over a continuous 30-second window.

- Reason: On a 1-vCPU server, transcoding a complex high-bitrate video is naturally slow (often running at $0.5\times$ real-time speed, e.g., 15 fps). A legitimate encode will still process frames monotonically every second. A misbehaving job—such as a malformed container triggering an infinite parsing loop, a broken bitstream parser spinning on corrupted NAL units, or memory recursion—will pin the CPU at 100% while completely ceasing to advance frame numbers or output timecodes.

- Action Taken: The worker detects the 30-second stall, issues SIGKILL to the process group, logs JOB_STALL_NO_FRAME_PROGRESS, deletes partial .tmp.mp4 outputs, and marks the database record as FAILED.

- Cost: Low ($0, a 15-line interval counter listening to the process stdout stream).

- Trigger for Revisiting: Transcoding ultra-dense keyframe sequences where complex scene analysis genuinely requires more than 30 seconds to decode a single GOP.

## Key Terms

- Magic Bytes: The initial sequence of binary values at the start of a file used by operating systems and parsers to identify the true file format regardless of file extension.

- Polyglot File: A crafted file that is valid in two or more completely different file formats simultaneously (e.g., a file that is both a valid MP4 video and an executable zip or shell script).

- NAL Unit (Network Abstraction Layer): The discrete data packet format used in H.264 video streams that packages raw compressed video data alongside synchronization headers.

- Decompression Bomb: A malicious file that is tiny when compressed on disk but expands into an enormous, unmanageable volume of uncompressed data when processed in memory.

- Display Matrix: Metadata embedded inside an MP4 video stream that instructs the player how many degrees to rotate the video frame (e.g., 90°, 180°, 270°) for correct playback without re-encoding the raw pixel data.
