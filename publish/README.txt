雾港疑案 v2.1 · 静态发布包（纯前端，无后端、无数据库）
=====================================================

一、这个文件夹里有什么
index.html            入口，双击就能玩
js/                   前端脚本 + 本地引擎 + 内嵌案件数据
css/styles.css        样式
audio/*.wav           10 个音效（hover/click/confirm/cancel/success/fail/warn/tick/scene/tutorial）

二、上传时怎么选（关键）
上传的是“整个 publish 文件夹里的所有内容”，不是只传 index.html。
- 正确：把 index.html、js 文件夹、css 文件夹、audio 文件夹一起上传，保持它们在同一个层级。
- 错误：只传 index.html（页面能开、但点案件白屏，因为读不到 js/cases-data.js）。

为什么不能拆散 js/css/audio
index.html 用相对路径引用它们（css/styles.css、js/app.js、audio/click.wav 等）。
少一个文件或目录层级变了，浏览器就 404；页面要么白屏，要么没声音。
本地引擎 engine.js 和案件数据 cases-data.js 也必须一起在 js/ 里：
- engine.js 负责在浏览器里接管所有 /api 请求（不联网）
- cases-data.js 里是 12 个案件的全部数据
缺 engine.js 会出现“请求失败”，缺 cases-data.js 会显示案件库为空。

三、GitHub Pages 具体步骤（免费，国内访问较慢）
1. 注册/登录 github.com
2. 右上角 + → New repository，名字例如 wugang-mystery，选 Public，Create
3. 进仓库 → Add file → Upload files → 把 publish 里的 index.html、js、css、audio 一起拖进去 → Commit changes
4. 仓库 Settings → Pages → Source 选 “Deploy from a branch” → Branch 选 main，文件夹选 /(root) → Save
5. 等 1-2 分钟，页面会给出链接，形如：
   https://你的用户名.github.io/wugang-mystery/
   （直接发这个链接，别人点开就能玩）

四、Gitee Pages 具体步骤（国内快，需实名）
1. 注册/登录 gitee.com 并完成实名认证
2. 新建仓库（公开），名字例如 wugang-mystery
3. 上传 publish 里的 index.html、js、css、audio（保持同级）
4. 仓库 → 服务 → Gitee Pages → 部署分支选 master/main → 启动
5. 链接形如：https://你的用户名.gitee.io/wugang-mystery/
   注意：Gitee Pages 免费版每次更新内容后要手动点“更新”重新部署。

五、链接长什么样
根路径：https://用户名.github.io/仓库名/      （自动加载 index.html）
也可以：https://用户名.github.io/仓库名/index.html
两者等价，发给别人任意一个都行。

六、对方能玩什么 / 不能玩什么
能玩：12 个案件（含第一课新手局）、看现场、问话、对质、两级提示、线索标记、
      便签、证据连线、结案评分与结局、结案摘要复制、演示模式、设置（音量/音效/特效/
      重放教程/重置进度）、音效。
不能玩：
- 进度只存在对方自己的浏览器 localStorage：换浏览器/换电脑/清缓存就没了；
- 没有后端，所以没有跨设备同步、没有真实 LLM（角色回复是内置规则版，与 exe 默认一致）；
- 用 file:// 直接双击打开时，个别浏览器禁用 localStorage，表现为能玩但刷新丢进度；
  用上面的 https 链接打开则正常。

七、发布前自检（在本机跑）
python tools/check_static.py
会检查：index.html 引用的 js/css/audio 是否都存在、是否有绝对路径/本地地址、
        /api/ 是否全部被本地引擎接管、音频是否齐全。
输出 PASS 才上传。

八、常见“打不开”排查
1. 白屏：js/、css/ 没传或层级变了 → 重新按“二”整包上传
2. 案件库为空：cases-data.js 没传
3. 点案件报“请求失败”：engine.js 没传，或 index.html 里 engine.js 被放到 app.js 后面
4. 没声音：audio/ 没传，或浏览器拦截自动播放（先点一下页面）
5. 手机打不开 file://：手机请用 https 链接
