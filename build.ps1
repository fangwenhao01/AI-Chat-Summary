# AI-Chat-Summary 打包脚本
# 使用方法: .\build.ps1

$version = "1.1.1"
$outputFile = "AI-Chat-Summary-v$version.zip"

Write-Host "正在打包 AI-Chat-Summary v$version..." -ForegroundColor Green

# 需要包含的文件和文件夹
$includeItems = @(
    "_locales",
    "css",
    "html", 
    "icons",
    "js",
    "lib",
    "manifest.json",
    "sw.js"
)

# 删除旧的打包文件
if (Test-Path $outputFile) {
    Remove-Item $outputFile
    Write-Host "已删除旧的打包文件" -ForegroundColor Yellow
}

# 创建临时文件夹
$tempDir = "temp_build"
if (Test-Path $tempDir) {
    Remove-Item -Recurse -Force $tempDir
}
New-Item -ItemType Directory -Path $tempDir | Out-Null

# 复制文件
foreach ($item in $includeItems) {
    if (Test-Path $item) {
        Copy-Item -Path $item -Destination $tempDir -Recurse
        Write-Host "✓ 已复制: $item" -ForegroundColor Cyan
    }
}

# 压缩文件
Compress-Archive -Path "$tempDir\*" -DestinationPath $outputFile

# 清理临时文件
Remove-Item -Recurse -Force $tempDir

Write-Host "`n✅ 打包完成: $outputFile" -ForegroundColor Green
Write-Host "文件大小: $([math]::Round((Get-Item $outputFile).Length / 1MB, 2)) MB" -ForegroundColor Green

