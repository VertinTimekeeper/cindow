/**
 * 种子数据内容表（纯数据，不含写入逻辑）。
 *
 * 写入规则见 prisma/seed.ts：
 * - 每行都有稳定业务键（username / slug / 标题+作者 / 复合唯一键 / 内容去重），
 *   重复执行 npm run setup 不会新增重复行。
 * - slug 同时决定两件事：新视频的稳定 id（seedvid-<slug>）与媒体目录轮换。
 *   媒体二进制不在这里生成，由 scripts/make-sample-media.sh 负责。
 * - hoursAgo 是相对种子运行时刻的小时数，用来制造「最近 24 小时 / 一周内 / 一月内」梯度。
 */

export type SeedUser = {
  username: string;
  displayName: string;
  email: string;
  bio: string;
  role: "USER" | "CREATOR" | "ADMIN";
};

export type SeedCategory = {
  name: string;
  slug: string;
  sort: number;
};

export type SeedVideo = {
  slug: string;
  title: string;
  description: string;
  /** Category.slug */
  category: string;
  tags: string[];
  /** User.username */
  author: string;
  durationSec: number;
  /** 展示用播放数，随发布时间递减制造梯度 */
  views: number;
  hoursAgo: number;
  /** 代码里真实存在的取值：processing | published | rejected | draft */
  status?: "published" | "rejected" | "draft";
  /** public | unlisted | private */
  visibility?: "public" | "private";
};

export type SeedComment = {
  content: string;
  replies: string[];
};

export const DEMO_PASSWORD = "cindow1234";

/** 每个种子账号的初始硬币余额；实际余额 = 初始余额 - 种子里已经投出的硬币 */
export const BASE_COIN_BALANCE = 20;

/** 演示账号自己最多投 8 枚，留足余额给「投币」交互的演示 */
export const DEMO_COIN_VIDEO_SLUGS = [
  "tech-02",
  "tech-03",
  "music-02",
  "music-03",
  "knowledge-04",
  "game-01",
  "animation-02",
  "life-05",
];

export const DEMO_FOLLOWING = ["lin", "mo", "kai", "alan", "duange", "shiqi", "mumu"];

/** 互相关注：既让「关注」列表有内容，也让「粉丝」列表有内容 */
export const EXTRA_FOLLOWS: Array<{ follower: string; following: string }> = [
  { follower: "lin", following: "demo" },
  { follower: "mo", following: "demo" },
  { follower: "kai", following: "demo" },
  { follower: "alan", following: "demo" },
  { follower: "duange", following: "demo" },
  { follower: "shiqi", following: "demo" },
  { follower: "mumu", following: "demo" },
  { follower: "lin", following: "alan" },
  { follower: "mo", following: "alan" },
  { follower: "shiqi", following: "alan" },
  { follower: "mumu", following: "kai" },
  { follower: "duange", following: "mo" },
];

export const SEED_USERS: SeedUser[] = [
  {
    username: "demo",
    displayName: "演示账号",
    email: "demo@cindow.local",
    bio: "骨架工程的默认账号，用来验证首页、分区与个人库的完整链路。",
    role: "ADMIN",
  },
  {
    username: "lin",
    displayName: "林与",
    email: "lin@cindow.local",
    bio: "拍生活，也拍失败的生活。租房改造 / 咖啡 / 通勤 vlog。",
    role: "CREATOR",
  },
  {
    username: "mo",
    displayName: "莫名",
    email: "mo@cindow.local",
    bio: "科普和声音各占一半。喜欢把复杂的事拆成能复述的几句话。",
    role: "CREATOR",
  },
  {
    username: "kai",
    displayName: "Kai",
    email: "kai@cindow.local",
    bio: "写代码，偶尔讲给别人听。偏爱标准库和能跑十年的小工具。",
    role: "CREATOR",
  },
  {
    username: "alan",
    displayName: "阿岚",
    email: "alan@cindow.local",
    bio: "动画分镜 / 手书，偶尔直播画画。更新慢，但每一条都重画三遍。",
    role: "CREATOR",
  },
  {
    username: "duange",
    displayName: "短歌",
    email: "duange@cindow.local",
    bio: "写点旋律，也拆别人的编曲。混音还在学，欢迎指正。",
    role: "CREATOR",
  },
  {
    username: "shiqi",
    displayName: "十七",
    email: "shiqi@cindow.local",
    bio: "主机游戏爱好者，偏爱独立游戏和很难的关卡。",
    role: "CREATOR",
  },
  {
    username: "mumu",
    displayName: "木木",
    email: "mumu@cindow.local",
    bio: "科技区新人，拆解各种小工具，顺便记录折腾的过程。",
    role: "CREATOR",
  },
];

export const CATEGORIES: SeedCategory[] = [
  { name: "动画", slug: "animation", sort: 1 },
  { name: "知识", slug: "knowledge", sort: 2 },
  { name: "生活", slug: "life", sort: 3 },
  { name: "音乐", slug: "music", sort: 4 },
  { name: "科技", slug: "tech", sort: 5 },
  { name: "游戏", slug: "game", sort: 6 },
];

/**
 * 43 条已发布稿件：动画 / 知识各 8 条，生活 / 音乐 / 科技各 7 条，游戏 6 条。
 * 时间梯度：15 条在最近 24 小时，10 条在一周内，18 条在一个月内。
 * 其中 6 条沿用旧种子的标题（写入逻辑会按「标题 + 作者」认领旧行，不产生重复稿件）。
 */
export const SEED_VIDEOS: SeedVideo[] = [
  // ---------- 动画 ----------
  {
    slug: "animation-01",
    title: "一格一格画完这段雨中奔跑：分镜复盘",
    description:
      "这段 8 秒的奔跑用了 96 张原画。逐卡拆解重心、脚步与雨的方向，顺便说说哪几卡被我重画了三遍。",
    category: "animation",
    tags: ["动画", "分镜", "手书"],
    author: "alan",
    durationSec: 432,
    views: 24580,
    hoursAgo: 3,
  },
  {
    slug: "animation-02",
    title: "用三个月做了一支 40 秒的短片，成本和教训都在这",
    description:
      "从剧本到成片，把时间、钱和返工的次数都摊开算一遍。最贵的一笔不是软件，是重做的背景。",
    category: "animation",
    tags: ["动画", "幕后", "原创"],
    author: "alan",
    durationSec: 615,
    views: 18220,
    hoursAgo: 26,
  },
  {
    slug: "animation-03",
    title: "火柴人也能打出打击感？动作设计的三个小技巧",
    description:
      "不用画细节，只靠预备、停顿和形变就能让动作有力。适合刚学分镜、还画不好人体的人。",
    category: "animation",
    tags: ["动画", "动作设计", "教程"],
    author: "alan",
    durationSec: 388,
    views: 9634,
    hoursAgo: 8,
  },
  {
    slug: "animation-04",
    title: "第一次做手书：从选曲到成片踩的五个坑",
    description:
      "选曲、卡点、图层命名、导出参数和字幕位置。全是我自己踩过、希望当时有人告诉我的事。",
    category: "animation",
    tags: ["手书", "动画", "经验"],
    author: "alan",
    durationSec: 502,
    views: 6108,
    hoursAgo: 96,
  },
  {
    slug: "animation-05",
    title: "把日常通勤画成 12 秒循环动画",
    description:
      "地铁、扶梯、便利店三个场景，每个四秒，首尾能接上。循环的秘诀是让第一帧和最后一帧差一张。",
    category: "animation",
    tags: ["动画", "循环", "练习"],
    author: "alan",
    durationSec: 12,
    views: 3402,
    hoursAgo: 288,
  },
  {
    slug: "animation-06",
    title: "角色转身总是崩？试试先画重心线",
    description:
      "转身崩坏多半不是透视问题，而是重心在中途丢了。用三条线定位胯、肩和视线，再补中间帧。",
    category: "animation",
    tags: ["动画", "分镜", "教程"],
    author: "alan",
    durationSec: 274,
    views: 8891,
    hoursAgo: 504,
  },
  {
    slug: "animation-07",
    title: "动画专业毕业作品幕后：场景、上色与配音",
    description:
      "一年做一部七分钟的片子，场景、上色、配音分别外包还是自己做？预算表和排期都放在简介里。",
    category: "animation",
    tags: ["动画", "幕后", "毕业设计"],
    author: "alan",
    durationSec: 741,
    views: 12930,
    hoursAgo: 35,
  },
  {
    slug: "animation-08",
    title: "十分钟动画分镜练习：一个动作拆成八格",
    description: "拿一个日常动作做拆解，重点不是画得好看，而是让观众看懂力量往哪走。",
    category: "animation",
    tags: ["动画", "分镜", "练习"],
    author: "demo",
    durationSec: 600,
    views: 3268,
    hoursAgo: 20,
  },

  // ---------- 知识 ----------
  {
    slug: "knowledge-01",
    title: "为什么高铁进站时窗户会「暗一下」？",
    description:
      "不是灯坏了，也不是玻璃变色。站台顶棚、隧道口和电压切换各贡献了一部分，逐个说清楚。",
    category: "knowledge",
    tags: ["科普", "物理", "生活常识"],
    author: "mo",
    durationSec: 196,
    views: 15320,
    hoursAgo: 2,
  },
  {
    slug: "knowledge-02",
    title: "冰箱里的霜是从哪来的：一次讲清凝华",
    description:
      "水汽从哪进冰箱、为什么结在蒸发器上、除霜按钮到底做了什么。顺带解释冷藏室为什么不结霜。",
    category: "knowledge",
    tags: ["科普", "物理", "自然"],
    author: "mo",
    durationSec: 421,
    views: 8840,
    hoursAgo: 6,
  },
  {
    slug: "knowledge-03",
    title: "发票、收据、小票，法律效力到底差在哪",
    description:
      "三种纸各自证明什么、报销和维权时分别认哪一种。内容只讲常识，不构成法律意见。",
    category: "knowledge",
    tags: ["科普", "法律", "生活常识"],
    author: "mo",
    durationSec: 512,
    views: 4370,
    hoursAgo: 30,
  },
  {
    slug: "knowledge-04",
    title: "为什么地图上的格陵兰岛那么大？",
    description:
      "墨卡托投影为了航海把高纬度拉长了。用几张对比图看看把格陵兰搬到赤道附近会发生什么。",
    category: "knowledge",
    tags: ["科普", "地理", "地图"],
    author: "mo",
    durationSec: 355,
    views: 21040,
    hoursAgo: 72,
  },
  {
    slug: "knowledge-05",
    title: "从一盏路灯说起：城市电网怎么运行的",
    description:
      "从路灯的定时开关讲到变电站的负荷调度，解释为什么深夜电压会略高一点。",
    category: "knowledge",
    tags: ["科普", "工程", "电力"],
    author: "mo",
    durationSec: 638,
    views: 7660,
    hoursAgo: 216,
  },
  {
    slug: "knowledge-06",
    title: "古人怎么保存冰？说清「冰窖」的构造",
    description:
      "冬天凿冰、藏进地窖、夏天取出。隔热层、排水沟和出入口朝向，每一步都有讲究。",
    category: "knowledge",
    tags: ["科普", "历史", "自然"],
    author: "mo",
    durationSec: 447,
    views: 5990,
    hoursAgo: 432,
  },
  {
    slug: "knowledge-07",
    title: "你家的 Wi-Fi 为什么穿不过承重墙",
    description:
      "2.4G 和 5G 各擅长什么、钢筋和水分如何吃掉信号。最后给三种不改装修的改善办法。",
    category: "knowledge",
    tags: ["科普", "通信", "生活常识"],
    author: "mo",
    durationSec: 289,
    views: 13270,
    hoursAgo: 15,
  },
  {
    slug: "knowledge-08",
    title: "为什么雨后的空气闻起来不一样？",
    description: "从放线菌到土臭素，聊聊那股「雨后味道」到底从哪来，以及鼻子为什么对它这么敏感。",
    category: "knowledge",
    tags: ["科普", "化学", "自然"],
    author: "mo",
    durationSec: 253,
    views: 9342,
    hoursAgo: 10,
  },

  // ---------- 生活 ----------
  {
    slug: "life-01",
    title: "把出租屋的两平米阳台改成能坐下来的小花园",
    description:
      "预算 800 块，三个月时间。记录从量尺寸、搭架子到第一朵花开的全过程。附上踩过的坑：防水、承重和朝向。",
    category: "life",
    tags: ["改造", "vlog", "租房"],
    author: "lin",
    durationSec: 620,
    views: 12840,
    hoursAgo: 1,
  },
  {
    slug: "life-02",
    title: "手冲咖啡：水温、研磨度、时间到底哪个先调",
    description: "同一支豆子冲 12 杯，只改一个变量，用味道差异说明参数之间的先后顺序。",
    category: "life",
    tags: ["咖啡", "教程"],
    author: "lin",
    durationSec: 540,
    views: 5321,
    hoursAgo: 5,
  },
  {
    slug: "life-03",
    title: "一周只买一次菜，我怎么安排冰箱和菜单",
    description:
      "先定菜单再买菜，按保鲜期分三层放。附一张可以照着填的周计划表，两个人一周大概 180 块。",
    category: "life",
    tags: ["生活", "vlog", "省钱"],
    author: "lin",
    durationSec: 486,
    views: 9120,
    hoursAgo: 27,
  },
  {
    slug: "life-04",
    title: "旧木桌翻新：砂纸、木蜡油和一下午",
    description:
      "从 120 目磨到 400 目，中间补了一次裂缝。木蜡油和清漆的区别也顺便试给你看。",
    category: "life",
    tags: ["改造", "木工", "教程"],
    author: "lin",
    durationSec: 523,
    views: 3820,
    hoursAgo: 48,
  },
  {
    slug: "life-05",
    title: "搬家十次后，我总结了一份打包清单",
    description:
      "按房间分箱、给箱子编号、最后装什么。哪些东西不要提前打包，清单在简介里可以直接抄。",
    category: "life",
    tags: ["生活", "租房", "清单"],
    author: "lin",
    durationSec: 401,
    views: 15680,
    hoursAgo: 192,
  },
  {
    slug: "life-06",
    title: "在 6 平米的厨房里做一顿四人饭",
    description:
      "台面只有一米二，靠顺序和锅具复用做完四菜一汤。时间轴按分钟标好了，跟着做不会乱。",
    category: "life",
    tags: ["生活", "美食", "vlog"],
    author: "lin",
    durationSec: 586,
    views: 7040,
    hoursAgo: 384,
  },
  {
    slug: "life-07",
    title: "通勤路上拍了一年，剪成三分钟",
    description:
      "同一条路、同一个时间点，四季的变化剪在一起。最后有一句我拍了很久才拍到的话。",
    category: "life",
    tags: ["vlog", "通勤", "剪辑"],
    author: "lin",
    durationSec: 187,
    views: 10240,
    hoursAgo: 44,
  },

  // ---------- 音乐 ----------
  {
    slug: "music-01",
    title: "合成器入门：一切从一条正弦波开始",
    description: "不用任何乐理，先听正弦波，再叠泛音、加包络，最后你会得到一个很像样的音色。",
    category: "music",
    tags: ["音乐制作", "合成器", "入门"],
    author: "mo",
    durationSec: 780,
    views: 7810,
    hoursAgo: 4,
  },
  {
    slug: "music-02",
    title: "把雨声采样做成一段氛围音乐",
    description:
      "录、降噪、切片、铺底。重点在怎么留住雨的空间感，而不是把它压成一条白噪音。",
    category: "music",
    tags: ["音乐制作", "氛围", "采样"],
    author: "duange",
    durationSec: 452,
    views: 6230,
    hoursAgo: 7,
  },
  {
    slug: "music-03",
    title: "五声音阶为什么听起来「中国」",
    description:
      "同样的五个音，换个落点就不一样。用三段旋律对比宫调和羽调，顺带说说配器的影响。",
    category: "music",
    tags: ["乐理", "五声音阶", "科普"],
    author: "duange",
    durationSec: 384,
    views: 11790,
    hoursAgo: 28,
  },
  {
    slug: "music-04",
    title: "只用三个和弦，写一首完整的歌",
    description:
      "主歌、副歌、桥段都用同一组和弦，靠旋律和编曲做出层次。工程文件会放在简介里。",
    category: "music",
    tags: ["编曲", "吉他", "教程"],
    author: "duange",
    durationSec: 495,
    views: 8720,
    hoursAgo: 72,
  },
  {
    slug: "music-05",
    title: "混音时先调什么？人声、鼓还是总线",
    description:
      "先定响度和空间，再修音色。给出一个可以复用的处理顺序，避免来回推翻前面的决定。",
    category: "music",
    tags: ["混音", "教程", "音乐制作"],
    author: "duange",
    durationSec: 641,
    views: 4380,
    hoursAgo: 240,
  },
  {
    slug: "music-06",
    title: "采样一首老唱片：版权和操作分别怎么做",
    description:
      "哪些采样可以直接用、哪些必须清权，以及清不到权时怎么重录。只讲流程，不构成法律意见。",
    category: "music",
    tags: ["采样", "版权", "音乐制作"],
    author: "duange",
    durationSec: 512,
    views: 5310,
    hoursAgo: 480,
  },
  {
    slug: "music-07",
    title: "现场演出的返听到底有多重要",
    description:
      "为什么排练好好的，上台就听不见自己。返听音箱、耳返和场地反射的差别，一次说清。",
    category: "music",
    tags: ["现场", "乐队", "经验"],
    author: "duange",
    durationSec: 322,
    views: 3890,
    hoursAgo: 52,
  },

  // ---------- 科技 ----------
  {
    slug: "tech-01",
    title: "用 200 行代码写一个能用的命令行待办",
    description: "不装框架、不引依赖，只用标准库。适合刚学完语法、想找个真实小项目练手的人。",
    category: "tech",
    tags: ["编程", "入门", "命令行"],
    author: "kai",
    durationSec: 960,
    views: 24517,
    hoursAgo: 9,
  },
  {
    slug: "tech-02",
    title: "自建 NAS 一年后：哪些功能真在用",
    description:
      "相册备份、下载机、私有 Git 和家庭影音，逐项算使用频率。最后给出一个更省事的最小配置。",
    category: "tech",
    tags: ["硬件", "自建服务", "复盘"],
    author: "kai",
    durationSec: 584,
    views: 16930,
    hoursAgo: 11,
  },
  {
    slug: "tech-03",
    title: "从零看懂 HTTPS：证书到底验证了什么",
    description:
      "握手过程按顺序走一遍，重点解释证书链和域名校验。不用记公式，知道每一步防的是谁就行。",
    category: "tech",
    tags: ["编程", "网络", "科普"],
    author: "kai",
    durationSec: 470,
    views: 13420,
    hoursAgo: 31,
  },
  {
    slug: "tech-04",
    title: "把旧笔记本改成家庭服务器，功耗实测",
    description:
      "待机、满载、挂硬盘三种状态的功耗都测了。结论是省下的电费大概两年能抵一台迷你主机。",
    category: "tech",
    tags: ["硬件", "折腾", "省钱"],
    author: "mumu",
    durationSec: 398,
    views: 7430,
    hoursAgo: 96,
  },
  {
    slug: "tech-05",
    title: "React 状态管理又变了？先搞清楚要解决什么问题",
    description:
      "先分清服务端状态和客户端状态，再谈用什么库。用一个真实页面的数据流演示三种方案。",
    category: "tech",
    tags: ["前端", "React", "编程"],
    author: "mumu",
    durationSec: 552,
    views: 9870,
    hoursAgo: 264,
  },
  {
    slug: "tech-06",
    title: "一个人维护开源项目：issue 怎么分类",
    description:
      "标签体系、回复模板、什么时候关闭 issue。维护两年后，我把流程压缩成了四条规则。",
    category: "tech",
    tags: ["开源", "经验", "编程"],
    author: "mumu",
    durationSec: 361,
    views: 4120,
    hoursAgo: 528,
  },
  {
    slug: "tech-07",
    title: "十分钟搭一个能用的 RSS 阅读器",
    description:
      "拉取、解析、去重、按时间排序，四步就能跑起来。代码不依赖数据库，适合当第一个练手项目。",
    category: "tech",
    tags: ["编程", "入门", "RSS"],
    author: "mumu",
    durationSec: 428,
    views: 8120,
    hoursAgo: 20,
  },

  // ---------- 游戏 ----------
  {
    slug: "game-01",
    title: "独立游戏是怎么做出来的：一份小团队时间表",
    description:
      "三个人、十四个月，从原型到上线。每个阶段花了多久、在哪里卡住，时间表放在简介里。",
    category: "game",
    tags: ["游戏", "独立游戏", "幕后"],
    author: "shiqi",
    durationSec: 512,
    views: 14210,
    hoursAgo: 13,
  },
  {
    slug: "game-02",
    title: "这个关卡为什么让人停不下来？拆解节奏设计",
    description:
      "把一段 90 秒的关卡按紧张度画成曲线，看它怎么安排喘息点和奖励。这种拆法也能用在自己的项目里。",
    category: "game",
    tags: ["游戏", "关卡设计", "分析"],
    author: "shiqi",
    durationSec: 466,
    views: 10360,
    hoursAgo: 33,
  },
  {
    slug: "game-03",
    title: "手柄漂移自己修：拆解、清理、换摇杆",
    description:
      "先判断是灰尘还是磨损，再决定清理还是换件。工具清单和焊接注意点都写在下面。",
    category: "game",
    tags: ["硬件", "手柄", "教程"],
    author: "shiqi",
    durationSec: 374,
    views: 6820,
    hoursAgo: 48,
  },
  {
    slug: "game-04",
    title: "速通玩家到底在练什么",
    description:
      "不是背路线那么简单，更多是在练容错和心态。和一位速通玩家聊了两小时，剪成这段。",
    category: "game",
    tags: ["游戏", "速通", "访谈"],
    author: "shiqi",
    durationSec: 589,
    views: 9270,
    hoursAgo: 144,
  },
  {
    slug: "game-05",
    title: "我玩了 200 小时，聊聊这作的数值问题",
    description:
      "前期爽、中期卡、后期溢出。用三张曲线图说明成长曲线和掉落率哪里出了问题。",
    category: "game",
    tags: ["游戏", "评测", "数值"],
    author: "shiqi",
    durationSec: 640,
    views: 7710,
    hoursAgo: 312,
  },
  {
    slug: "game-06",
    title: "用免费引擎做第一个可玩的 Demo",
    description:
      "从空白工程到能跑能跳的关卡，只用引擎自带资源。适合完全没做过游戏的人跟着做。",
    category: "game",
    tags: ["游戏", "开发", "入门"],
    author: "shiqi",
    durationSec: 448,
    views: 5840,
    hoursAgo: 576,
  },

  // ---------- 未发布状态：只为了验证创作中心的状态标签，不进入任何公开列表 ----------
  {
    slug: "demo-draft-01",
    title: "未剪完的周末：海边素材整理到一半",
    description: "先存成草稿，等补拍日出那段再发。",
    category: "life",
    tags: ["vlog", "生活"],
    author: "demo",
    durationSec: 0,
    views: 0,
    hoursAgo: 6,
    status: "draft",
    visibility: "private",
  },
  {
    slug: "alan-rejected-01",
    title: "海边素材误传（竖屏）",
    description: "上传后才发现素材比例不对，重新投稿横屏版本。",
    category: "animation",
    tags: ["动画", "练习"],
    author: "alan",
    durationSec: 78,
    views: 0,
    hoursAgo: 50,
    status: "rejected",
    visibility: "public",
  },
];

/** 被 tombstone 的根评论挂在这条视频下：它有一条可见子回复，所以必须保留占位行 */
export const TOMBSTONE_VIDEO_SLUG = "animation-01";
export const TOMBSTONE_ROOT: SeedComment = {
  content: "删掉的那条评论其实提了个好问题：为什么不用三渲二？",
  replies: ["因为想练手绘中间帧，三渲二会忍不住偷懒。", "这个理由说服我了，期待下一支。"],
};

/** 通用的评论池，任何分区都会抽到；内容尽量是真实视频站里会出现的问法与反馈 */
export const GENERAL_COMMENTS: SeedComment[] = [
  { content: "先收藏了，周末照着做一遍，做完回来汇报。", replies: ["等你反馈，尤其是第二步。"] },
  { content: "更新频率好稳定，辛苦了。", replies: [] },
  { content: "有个疑问：条件不一样的话，这套方法还成立吗？", replies: ["条件变了结论会变，下期补一个反例。"] },
  { content: "画质和声音都很舒服，是用什么录的？", replies: [] },
  { content: "看完顺手投了个币，这种内容值得。", replies: ["同投，希望能一直更下去。"] },
  { content: "节奏刚好，没有一句废话。", replies: [] },
];

/** 分区专属评论池：让不同分区看起来像不同社区 */
export const CATEGORY_COMMENTS: Record<string, SeedComment[]> = {
  animation: [
    {
      content: "分镜这段反复看了三遍，力量方向一下就清楚了。",
      replies: ["尤其是落地那一下，膝盖的缓冲很关键。", "同感，之前一直画不出重量。"],
    },
    { content: "请问用的什么软件？线条好干净。", replies: ["看起来像 TVPaint，等作者回复。"] },
    { content: "手书的选曲也太搭了，求歌名。", replies: [] },
    { content: "作画崩坏那部分太真实了，我自己画也是这样。", replies: [] },
  ],
  knowledge: [
    { content: "讲得比课本清楚，尤其是最后那个类比。", replies: ["+1，类比一出来就懂了。"] },
    { content: "求参考文献，想顺着看下去。", replies: ["简介里应该有，晚点确认。"] },
    { content: "原来如此，我一直以为是另一个原因。", replies: [] },
    { content: "这个实验自己在家能做吗？需要什么器材？", replies: ["需要温度计，其他都好准备。"] },
  ],
  life: [
    { content: "这个改造思路可以抄作业吗？租房党狂喜。", replies: ["先问房东，防水一定要做好。"] },
    { content: "预算表能分享一下吗，谢谢。", replies: [] },
    { content: "看到失败那段笑了，太真实。", replies: ["失败才是常态，成功那条是第十次。"] },
    { content: "冰箱收纳那招今晚就试。", replies: [] },
  ],
  music: [
    { content: "终于有人讲顺序了，之前一直瞎调。", replies: [] },
    { content: "这个音色能分享预设吗？", replies: ["同求，听起来像减法合成。"] },
    { content: "五声音阶那段举个反例会更清楚。", replies: ["下期会补，谢谢建议。"] },
    { content: "戴耳机听细节好多，感谢。", replies: [] },
  ],
  tech: [
    { content: "标准库党狂喜，就喜欢这种不引依赖的。", replies: ["+1，能直接抄去用。"] },
    { content: "有没有仓库地址？想跟着敲一遍。", replies: ["简介里应该有。"] },
    { content: "功耗数据能补一张表吗，想看满载。", replies: ["下次补测，先记下了。"] },
    { content: "HTTPS 这块讲得克制，没有堆术语。", replies: [] },
  ],
  game: [
    { content: "关卡节奏拆得很到位，尤其是喘息点。", replies: ["喘息点这个说法很准。"] },
    { content: "手柄漂移我的也是，准备照这个修。", replies: ["记得先备份固件。"] },
    { content: "200 小时的结论比首发评测可信。", replies: [] },
    { content: "求引擎名字，想做个同类型的小 Demo。", replies: ["看起来是 Godot。"] },
  ],
};

type DanmakuLine = [timeSec: number, content: string, color?: string];

/** 旧种子的 6 条弹幕按新 slug 归位：写入前会按「时间点 + 内容」查重，不会叠出两条一样的 */
export const LEGACY_DANMAKU: Record<string, DanmakuLine[]> = {
  "life-01": [
    [1.2, "这个架子是自己焊的吗"],
    [2.6, "防水用的什么材料呀"],
    [4.1, "朝北的阳台能种什么", "#9be7e3"],
    [5.8, "前面这段加速太真实了"],
    [7.2, "求架子链接"],
    [8.5, "已经跟着改了，感谢"],
    [10.1, "预算控制得真好"],
    [12.4, "等一个第二年开花"],
  ],
  "knowledge-08": [
    [1.0, "土臭素！我记住这个词了"],
    [3.2, "所以是细菌的味道？"],
    [4.9, "难怪下雨前也会闻到", "#ffd76e"],
    [6.4, "鼻子敏感这段有意思"],
    [8.0, "求参考文献"],
    [9.6, "讲得比课本清楚"],
  ],
  "tech-01": [
    [0.8, "标准库党狂喜"],
    [2.4, "能换成 Rust 吗"],
    [3.9, "200 行有点猛"],
    [5.5, "这个参数解析写得好干净"],
    [7.1, "收藏了，周末跟着敲"],
    [8.8, "有没有仓库地址"],
    [10.2, "命令行配色是哪个主题"],
    [11.6, "讲得真细"],
    [13.0, "已 star"],
  ],
  "life-02": [
    [1.1, "先调研磨度，亲测"],
    [3.0, "水温 92 度会不会太高"],
    [4.6, "这个对比实验太费豆子了哈哈"],
    [6.2, "终于有人讲顺序了"],
    [7.8, "求器具清单", "#ffd76e"],
  ],
  "music-01": [
    [0.9, "正弦波真的很好听"],
    [2.5, "泛音叠起来瞬间像样了"],
    [4.0, "包络是灵魂"],
    [5.7, "求推荐免费合成器"],
    [7.4, "这个音色能用到曲子里"],
    [9.1, "想起大学信号课"],
    [10.8, "已保存"],
  ],
  "animation-08": [
    [1.3, "八格拆解刚好"],
    [3.1, "力量方向这段讲透了"],
    [4.8, "自己画总是画不清楚"],
    [6.5, "可以出个续集吗"],
    [8.2, "收藏练起来了"],
  ],
};

/** 其余视频按分区取弹幕，时间点均匀铺在开头两分钟 */
export const DANMAKU_BY_CATEGORY: Record<string, string[]> = {
  animation: [
    "这一卡的节奏绝了",
    "力量方向终于看懂了",
    "求笔刷",
    "线条好稳",
    "这段循环我能看一天",
    "作画监督辛苦了",
  ],
  knowledge: [
    "原来是这样",
    "课本要是这么讲就好了",
    "求参考文献",
    "这个类比太形象",
    "已转发给家里人",
    "涨知识了",
  ],
  life: [
    "租房党表示学到了",
    "预算控制得真好",
    "这个收纳我也想试",
    "失败那段太真实",
    "求清单",
    "房东同意吗哈哈",
  ],
  music: [
    "这个音色好听",
    "包络一加就不一样了",
    "求预设",
    "戴耳机体验更好",
    "这段旋律记住了",
    "低频有点糊？",
  ],
  tech: [
    "标准库党报到",
    "求仓库地址",
    "这个排查思路学到了",
    "功耗多少",
    "已 star",
    "讲得真细",
  ],
  game: [
    "这个关卡我也卡了很久",
    "节奏确实舒服",
    "手柄同款漂移",
    "数值这块说透了",
    "求引擎",
    "速通太强了",
  ],
};

export const DANMAKU_TIMES = [3.6, 12.4, 28.0, 51.5, 96.0, 158.0];
