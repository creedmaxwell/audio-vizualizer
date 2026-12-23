param(
    [switch]$InstallToSystemVst3
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path "$PSScriptRoot\..\.."
$WebDir = Join-Path $RepoRoot "web"
$VstDir = Join-Path $RepoRoot "vst"
$BuildDir = Join-Path $VstDir "build"

Write-Host "=== 1/3 Building shared WebGL2 ASCII bundle ===" -ForegroundColor Cyan
Push-Location $WebDir
if (-not (Test-Path "node_modules")) {
    npm install
}
npm run build
Pop-Location

Write-Host "=== 2/3 Configuring JUCE 8 VST3 (WebView2) with CMake ===" -ForegroundColor Cyan
cmake -S $VstDir -B $BuildDir -A x64

Write-Host "=== 3/3 Compiling Release VST3 + Standalone ===" -ForegroundColor Cyan
cmake --build $BuildDir --config Release --target ASCIIImpulse_VST3 ASCIIImpulse_Standalone --parallel

$Vst3Artifact = Join-Path $BuildDir "ASCIIImpulse_artefacts\Release\VST3\ASCII Impulse Visualizer.vst3"
Write-Host ""
Write-Host "Built VST3 successfully:" -ForegroundColor Green
Write-Host "  $Vst3Artifact"

if ($InstallToSystemVst3) {
    $Dest = "C:\Program Files\Common Files\VST3\ASCII Impulse Visualizer.vst3"
    Write-Host "Installing into $Dest ..." -ForegroundColor Yellow
    if (Test-Path $Dest) { Remove-Item $Dest -Recurse -Force }
    Copy-Item $Vst3Artifact $Dest -Recurse -Force
    Write-Host "Installed! Open FL Studio -> Options -> Manage Plugins -> Find installed plugins." -ForegroundColor Green
} else {
    Write-Host ""
    Write-Host "To install for FL Studio, copy the .vst3 folder above into:" -ForegroundColor Yellow
    Write-Host "  C:\Program Files\Common Files\VST3\"
    Write-Host "Or re-run this script in an Administrator PowerShell with -InstallToSystemVst3."
}
