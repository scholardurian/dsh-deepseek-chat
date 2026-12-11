# 把构建产物装进本机 DSH 的 desktop profile，供本地测试。
# 用法（仓库根目录）：pwsh -NoProfile -File ./scripts/install-to-profile.ps1
#
# 做三件事：备份上一份 → 清掉旧的 lib/assets（pnpm 装出来的文件是硬链接，必须删后再写）
# → 复制新的 lib、assets、package.json。改完代码重跑一次即可，然后重载 DSH。

$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$target = Join-Path $env:USERPROFILE '.dsh\profiles\desktop\node_modules\dsh-deepseek-chat'

if (-not (Test-Path -LiteralPath $target)) {
    throw "没找到已安装的插件：$target`n先在 DSH 里安装一次 dsh-deepseek-chat，再用本地覆盖。"
}
if (-not (Test-Path -LiteralPath (Join-Path $repo 'lib\client.js'))) {
    throw "lib/client.js 不存在，先执行 pnpm build:plugin"
}

$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$backupRoot = Join-Path $repo 'artifacts\profile-backup'
$backup = Join-Path $backupRoot "dsh-deepseek-chat-$stamp"
New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
Copy-Item $target $backup -Recurse -Force
Write-Host "已备份上一份到 $backup" -ForegroundColor DarkGray

foreach ($dir in @('lib', 'assets')) {
    $path = Join-Path $target $dir
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
    New-Item -ItemType Directory -Path $path | Out-Null
}

Copy-Item (Join-Path $repo 'lib\*') (Join-Path $target 'lib') -Recurse -Force
Copy-Item (Join-Path $repo 'assets\*') (Join-Path $target 'assets') -Recurse -Force
Copy-Item (Join-Path $repo 'package.json') (Join-Path $target 'package.json') -Force

$built = (Get-Item (Join-Path $repo 'lib\client.js')).LastWriteTime
$installed = (Get-Item (Join-Path $target 'lib\client.js')).LastWriteTime
Write-Host ("已安装：$target") -ForegroundColor Green
Write-Host ("client.js 源 {0:HH:mm:ss} → 目标 {1:HH:mm:ss}" -f $built, $installed) -ForegroundColor Green
Write-Host '下一步：在 DSH 里重载插件（或重启 DSH）。' -ForegroundColor Yellow