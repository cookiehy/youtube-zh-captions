# YouTube 中文字幕修复 · Shadowrocket 模块

让 iOS 官方 YouTube App 的「自动翻译」重新能显示简体和繁体中文字幕。不需要 API Key。

## 安装

1. 复制模块地址：

   ```
   https://raw.githubusercontent.com/cookiehy/youtube-zh-captions/main/YouTube-Chinese-Captions.sgmodule
   ```

2. Shadowrocket → 配置 → 模块 → 右上角 `+` → 粘贴 → 下载，并保持勾选。
3. 当前配置右侧 ⓘ → HTTPS 解密 → 打开，生成证书并安装；再到 iOS 设置 → 通用 → 关于本机 → 证书信任设置里信任它。已经装过证书可跳过。
4. 重新连接 Shadowrocket，从后台划掉 YouTube 再打开。
5. 播放视频 → 设置 → 字幕 → 自动翻译 → 选「中文（简体）」或「中文（繁体）」。

刚装好时如果菜单里还没有「中文（简体）」，在 YouTube 里停留十几秒，再把 App 划掉重开一次。选好语言后，译文一般几秒内出现。

想固定输出一种：点一下模块 → 编辑参数 → 「输出」填 `simplified`（总是简体）或 `traditional`（总是繁体）。例如填 `simplified` 后，在 App 里选「中文（繁体）」显示的也是简体。

## 问题出在哪里（2026 年 12 月实测）

| | 现象 | 原因 |
|---|---|---|
| 简体 | 菜单里没有这一项 | YouTube 发给 iOS 客户端的翻译语言表只有 18 种，不含 `zh-Hans` |
| 繁体 | 选了也不显示 | 字幕接口对 `tlang=zh-*` 的请求大多返回 HTTP 429 |

不带翻译参数的原文字幕一直正常。

## 模块做了什么

- 在播放信息里补上「中文（简体）」。App 平时通过一条加密通道拿播放信息，模块把这条通道的地址和密钥从列表与配置里隐去，App 就会改用普通接口。因此打开视频可能会慢一点点。
- 截住中文字幕请求，改取原文字幕，按整句交给 Google 翻译，再按原来的时间轴返回给 App。
- 任何一步失败都会放行 App 自己的请求，不会比原来更差。

只处理 `tlang=zh…` 的字幕请求，其他语言不受影响。字幕文字会发送给 Google 翻译；不收集、不上传别的数据。

## 说明

- 只对 `youtubei.googleapis.com`、`www.youtube.com`、`m.youtube.com` 做 HTTPS 解密，不解密视频流量。
- 规则里拒绝了上面前两个域名的 QUIC（UDP 443），App 会自动改用普通 HTTPS，脚本才能处理。
- 视频画面里自带的字幕、以及没有任何字幕轨的视频，无法翻译。
- 译文是机器翻译，自动识别的原文有错时译文也会错。

## 测试

```
node test/run.mjs                       # 离线测试
node test/live.mjs VIDEO_ID zh-Hans     # 用真实视频走一遍
```

## English

Shadowrocket module that repairs Chinese auto-translated captions in the official YouTube iOS app. YouTube leaves Simplified Chinese out of the iOS caption menu and answers most Chinese caption translations with HTTP 429. The module adds the missing menu entry (it makes the app use its readable player API by hiding the encrypted route, so video traffic is never decrypted), then answers Chinese caption requests itself: it fetches the original captions, translates them by sentence with Google Translate, and returns them in the format the app asked for. No API key needed. Import the URL above.

MIT License.
