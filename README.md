# Surge 模块

模块地址：

```text
NodeSeek 签到    https://raw.githubusercontent.com/yiyu12138/Module/main/nodeseek/NodeSeek.sgmodule
小黑盒签到       https://raw.githubusercontent.com/yiyu12138/Module/main/heybox/xiaoheihe-checkin.sgmodule
```

raw 被墙时用 jsDelivr（有缓存，更新后可能要等几分钟）：

```text
NodeSeek 签到    https://cdn.jsdelivr.net/gh/yiyu12138/Module@main/nodeseek/NodeSeek.sgmodule
小黑盒签到       https://cdn.jsdelivr.net/gh/yiyu12138/Module@main/heybox/xiaoheihe-checkin.sgmodule
```

## 用法

Surge → 首页 → 模块 → 安装新模块，粘贴上面的地址；或用浏览器直接打开地址，Surge 会接管安装。

模块里只放 `.sgmodule` 和它引用的 `.js`，脚本地址全部指向本仓库 `main` 分支，可长期引用。

## 文件结构

```text
Module/
├── nodeseek/                       # NodeSeek 签到
│   ├── NodeSeek.sgmodule
│   └── NodeSeek.js
└── heybox/                         # 小黑盒签到
    ├── xiaoheihe-checkin.sgmodule
    └── heybox.js
```
