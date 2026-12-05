# Installs PAT-based Supabase MCP auth (bypasses broken OAuth DCR).
#
# Usage:
#   .\scripts\install-supabase-mcp-pat.ps1
#   # paste token when prompted
#
# Or:
#   $env:SUPABASE_ACCESS_TOKEN = 'sbp_...'
#   .\scripts\install-supabase-mcp-pat.ps1

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$cursorDir = Join-Path $root ".cursor"
New-Item -ItemType Directory -Force -Path $cursorDir | Out-Null

$token = $env:SUPABASE_ACCESS_TOKEN
if (-not $token) {
  $secure = Read-Host -AsSecureString "Paste Supabase personal access token"
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

$token = $token.Trim()
if (-not $token) { throw "Empty token" }

# Persist for this Windows user so ${SUPABASE_ACCESS_TOKEN} configs resolve.
[Environment]::SetEnvironmentVariable("SUPABASE_ACCESS_TOKEN", $token, "User")
$env:SUPABASE_ACCESS_TOKEN = $token

# Cursor interpolates ${env:NAME}. Bare ${SUPABASE_ACCESS_TOKEN} is sent literally
# and overrides a successful OAuth access token → immediate 401 after callback.
$template = @'
{
  "mcpServers": {
    "supabase": {
      "type": "http",
      "url": "https://mcp.supabase.com/mcp?project_ref=nxgpwlcxakcoknbvujym&features=database,docs&skip_elicitations=execute_sql,apply_migration",
      "headers": {
        "Authorization": "Bearer ${env:SUPABASE_ACCESS_TOKEN}"
      }
    }
  }
}
'@

# Local file with the literal Bearer token for clients that don't expand env vars.
$local = @{
  mcpServers = @{
    supabase = @{
      type = "http"
      url  = "https://mcp.supabase.com/mcp?project_ref=nxgpwlcxakcoknbvujym&features=database,docs&skip_elicitations=execute_sql,apply_migration"
      headers = @{
        Authorization = "Bearer $token"
      }
    }
  }
} | ConvertTo-Json -Depth 8

Set-Content -Path (Join-Path $cursorDir "mcp.json") -Value $template -Encoding utf8
Set-Content -Path (Join-Path $cursorDir "mcp.local.json") -Value $local -Encoding utf8
Set-Content -Path (Join-Path $root ".mcp.json") -Value $local -Encoding utf8

Write-Host "Done."
Write-Host "- Set User env SUPABASE_ACCESS_TOKEN"
Write-Host "- Wrote .cursor/mcp.json (env-var template)"
Write-Host "- Wrote .cursor/mcp.local.json and .mcp.json (literal Bearer; gitignored)"
Write-Host ""
Write-Host "Next:"
Write-Host "1. Fully quit Cursor (all windows) and reopen so env + MCP reload."
Write-Host "2. In Settings > Tools & MCP: if 'Supabase' plugin still tries OAuth, disable that plugin server and keep the project mcp.json 'supabase' server."
Write-Host "3. Tell the agent to verify list_tables / execute_sql."
