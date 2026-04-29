# 未来学习大楼空教室页面

这是一个个人自用的静态空教室页面。手机端只访问 GitHub Pages 页面；电脑端手动运行更新脚本，复用本地浏览器登录态抓取北邮教务系统的未来学习大楼整周课表。

## 初次准备

1. 安装 Node.js 和 Git。
2. 在本目录运行：

   ```powershell
   npm install
   ```

   本项目使用 `playwright-core` 调用电脑已有的 Microsoft Edge，不会下载 Playwright 自带浏览器。

3. 创建一个 GitHub 空仓库，并在本目录初始化 Git：

   ```powershell
   git init
   git add .
   git commit -m "Initial classroom site"
   git branch -M main
   git remote add origin <你的 GitHub 仓库地址>
   git push -u origin main
   ```

4. 在 GitHub 仓库设置里启用 Pages，Source 选择 `Deploy from a branch`，分支选择 `main`，目录选择 `/root`。

## 更新数据

运行：

```powershell
npm run update
```

脚本会打开一个 Edge/Chromium 窗口。如果教务系统未登录，请在窗口中手动登录，回到终端按 Enter。脚本不会保存教务密码。

生成的数据写入：

```text
data/week.json
```

## 更新并发布

运行：

```powershell
npm run publish
```

它会先更新 `data/week.json`，如果数据有变化，就自动 `git commit` 并 `git push`。

## 本地预览

```powershell
npm run serve
```

然后打开：

```text
http://127.0.0.1:4173
```

## 安全边界

- `.edge-profile/` 保存的是本机浏览器登录态，已经在 `.gitignore` 中，不应提交。
- 更新脚本结束后会清理 `.edge-profile/` 内的浏览器缓存目录，只保留维持登录态所需的数据。
- `data/week.json` 只包含未来学习大楼空教室数据，不包含账号、Cookie、密码或请求头。
- 如果数据超过 24 小时未更新，页面会提示可能过期。
