@echo off
setlocal enableextensions disabledelayedexpansion
pushd "%~dp0..\mcp-server" || exit /b 1
node -e "const [major,minor]=process.versions.node.split('.').map(Number);if(major<22||(major===22&&minor<16))process.exit(1);require('node:sqlite')" || (
  echo Install Node.js 24 LTS with SQLite support. 1>&2
  goto failed
)
if not exist "node_modules\@modelcontextprotocol\server\package.json" (
  if not exist "package-lock.json" (
    echo Missing dependencies. Extract the entire MCPFabric Enhanced package. 1>&2
    goto failed
  )
  call npm.cmd ci --include=dev --ignore-scripts --no-audit --no-fund 1>&2
  if errorlevel 1 goto failed
)
if not exist "dist\index.js" (
  call npm.cmd run build 1>&2
  if errorlevel 1 goto failed
)
set "MCPFABRIC_TRANSPORT=stdio"
if not defined MCPFABRIC_TOOLSETS set "MCPFABRIC_TOOLSETS=edit"
if not defined MCPFABRIC_INSTANCE set "MCPFABRIC_INSTANCE=builder"
if not defined MCPFABRIC_TIMEOUT_MS set "MCPFABRIC_TIMEOUT_MS=75000"
node "dist\index.js"
set "result=%errorlevel%"
popd
exit /b %result%

:failed
popd
exit /b 1
