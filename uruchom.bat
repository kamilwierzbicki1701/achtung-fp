@echo off
title ACHTUNG! FP - Serwer Multiplayer 3D
cd /d "%~dp0"

if not exist "node_modules" (
  echo Instalowanie zaleznosci...
  call npm install
)

if not exist "dist" (
  echo Budowanie klienta...
  call npm run build:client
)

if not exist "dist-server" (
  echo Budowanie serwera...
  call npm run build:server
)

echo Uruchamianie serwera ACHTUNG! FP na http://localhost:3000 ...
start "" http://localhost:3000
node dist-server/server/index.js
pause
