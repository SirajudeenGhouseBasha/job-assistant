param(
  [string]$ContainerName = "job-assistant-postgres-1",
  [string]$DbUser = "job_hunter",
  [string]$DbName = "job_hunter",
  [string]$BackupDir = ".\backups\postgres"
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$timestamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
$outFile = Join-Path $BackupDir "job_hunter_$timestamp.dump"

Write-Host "Creating PostgreSQL backup from $ContainerName to $outFile ..."
docker exec $ContainerName pg_dump -U $DbUser -d $DbName --format=custom --no-owner --no-privileges > $outFile
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $outFile) -or (Get-Item $outFile).Length -eq 0) {
  throw "Backup failed or produced an empty file."
}
$hash = (Get-FileHash -Path $outFile -Algorithm SHA256).Hash
"$hash  $(Split-Path -Leaf $outFile)" | Set-Content -Path "$outFile.sha256"
Write-Host "Backup complete: $outFile (SHA256: $hash)"
