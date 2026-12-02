@echo off
setlocal
cd /d "%~dp0"
title KeyPath setup
echo.
echo  KeyPath setup
echo  -------------
echo  This installs what KeyPath needs (Python packages, the piano AI model and the sheet music reader).
echo  The first time it downloads a few GB, so it can take 10-30 minutes. Keep this window open.
echo.

set "PY="
for %%v in (3.11 3.12 3.10) do (
  if not defined PY (
    py -%%v --version >nul 2>nul && set "PY=py -%%v"
  )
)
if not defined PY (
  echo Python was not found. Installing Python 3.11 with winget...
  winget install -e --id Python.Python.3.11 --accept-source-agreements --accept-package-agreements
  if errorlevel 1 (
    echo.
    echo Could not install Python automatically.
    echo Install Python 3.11 from https://www.python.org/downloads/ ^(tick "Add python.exe to PATH"^), then run Setup again.
    pause
    exit /b 1
  )
  echo.
  echo Python is installed. Close this window and double-click Setup again to continue.
  pause
  exit /b 0
)
echo Using %PY%

if not exist ".venv\Scripts\python.exe" (
  echo Creating a private Python environment...
  %PY% -m venv .venv || goto :fail
)
set "VPY=.venv\Scripts\python.exe"
%VPY% -m pip install --upgrade pip || goto :fail

where nvidia-smi >nul 2>nul
if errorlevel 1 (
  echo No NVIDIA graphics card found: installing the CPU version of PyTorch ^(songs take a few minutes each^).
  %VPY% -m pip install torch --index-url https://download.pytorch.org/whl/cpu || goto :fail
) else (
  echo NVIDIA graphics card found: installing the GPU version of PyTorch ^(fast^).
  %VPY% -m pip install torch --index-url https://download.pytorch.org/whl/cu121 || goto :fail
)
%VPY% -m pip install -r requirements.txt || goto :fail

echo.
echo Downloading the Pop2Piano model ^(about 1 GB, first time only^)...
%VPY% -c "import pipeline; pipeline.load_pop2piano(lambda p, l: print(l)); print('Model ready.')" || goto :fail

echo.
echo Installing the sheet music reader ^(reads photos and PDFs of sheet music, about 300 MB^)...
if "%PY%"=="py -3.10" (
  echo  Skipped: the sheet music reader needs Python 3.11 or newer. Install Python 3.11 and run Setup again to add it.
  goto :shortcut
)
if not exist ".venv-omr\Scripts\python.exe" (
  %PY% -m venv .venv-omr || goto :omrfail
)
.venv-omr\Scripts\python.exe -m pip install --upgrade pip >nul || goto :omrfail
.venv-omr\Scripts\python.exe -m pip install "homr[cpu]==0.7.1" || goto :omrfail
.venv-omr\Scripts\homr.exe --init || goto :omrfail
echo Sheet music reader ready.
goto :shortcut

:omrfail
echo.
echo  The sheet music reader could not be installed ^(see the error above^). Everything else works.
echo  Run Setup again later to retry, or send Claude a screenshot.
echo.

:shortcut
echo Creating a KeyPath shortcut on your Desktop...
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\KeyPath.lnk'); $s.TargetPath='%~dp0KeyPath.bat'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='%SystemRoot%\System32\SHELL32.dll,137'; $s.Save()"

echo.
echo  All set! Double-click "KeyPath" on your Desktop to start.
echo.
pause
exit /b 0

:fail
echo.
echo  Setup stopped because of the error above. Take a screenshot of this window and send it to Claude.
pause
exit /b 1
