@echo off
rem Windows shim for the Expo-generated settings.gradle.
rem
rem Two jobs, both non-obvious:
rem
rem  1. chcp 65001 - Gradle reads child-process stdout with the system ANSI code
rem     page (GBK on this machine). Node writes UTF-8, so switch the shell first
rem     or autolinking silently emits an empty dependency list.
rem
rem  2. Delegate to node-resolve.js - Gradle passes the command as an argv LIST,
rem     but cmd.exe only ever receives ONE string. Everything after --print or
rem     --eval therefore arrives with its quotes stripped and spaces split, and
rem     node sees a truncated script. node-resolve.js rejoins the arguments and
rem     reinterprets them.
rem
rem This file is resolved from apps/mobile (Gradle's working directory) via PATH,
rem NOT from the android/ rootDir - keep the copy in the PATH shim directory in
rem sync with this one.
chcp 65001 >nul
setlocal
"%NODE_EXE%" "%~dp0node-resolve.js" %*
exit /b %ERRORLEVEL%