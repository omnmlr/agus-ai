[CmdletBinding()]
param(
  [string]$FunctionZip,
  [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$FunctionSha256,
  [string]$CompanionApk,
  [string]$RollbackZip,
  [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$RollbackSha256,
  [int]$ExpectedActiveDeployment,
  [string]$AndroidSdk = (Join-Path $env:LOCALAPPDATA 'Android/Sdk'),
  [string]$CredentialStore = (Join-Path $env:USERPROFILE '.agus-deployment/mobileinfra.encrypted'),
  [string]$ReviewedFixture,
  [string]$ManifestPublicFile,
  [guid]$PublisherId,
  [guid]$ContributorId,
  [guid]$ReviewerId,
  [ValidateSet('SignRelease','PublicRelease','NeonPreview','PaidPreflight','PauseNeon','StartStockholm','VerifyPaid','StopStockholm','ResumeNeon')]
  [string]$Mode = 'NeonPreview',
  [ValidatePattern('^[a-zA-Z0-9_.-]+$')][string]$StockholmSshAlias,
  [ValidatePattern('^/[a-zA-Z0-9_/-]+$')][string]$StockholmReleaseDirectory,
  [ValidatePattern('^[a-f0-9]{40}$')][string]$ReleaseRevision,
  [string]$UnsignedCompanion,
  [string]$UnsignedReviewedFixture,
  [string]$SignedOutputDirectory,
  [string]$CompanionSigningStore,
  [switch]$Activate
)

$ErrorActionPreference = 'Stop'
if ($Mode -eq 'SignRelease' -or ($Mode -eq 'PublicRelease' -and !$CompanionApk)) {
  if (!$UnsignedCompanion -or !$UnsignedReviewedFixture -or !$ReleaseRevision -or !$SignedOutputDirectory) {
    throw 'Provide both unsigned release files, their exact revision and a fresh output directory.'
  }
  $signer = @(
    (Join-Path $PSScriptRoot 'scripts/android/Release-Companion.ps1'),
    (Join-Path $PSScriptRoot '../../scripts/android/Release-Companion.ps1')
  ) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
  if (!$signer) { throw 'The Companion signing script is missing from the verified operator bundle.' }
  $parameters = @{
    UnsignedApk = $UnsignedCompanion
    UnsignedReviewedFixture = $UnsignedReviewedFixture
    SourceRevision = $ReleaseRevision
    OutputDirectory = $SignedOutputDirectory
    AndroidSdk = $AndroidSdk
  }
  if ($CompanionSigningStore) { $parameters.SigningStore = $CompanionSigningStore }
  & $signer @parameters
  if ($Mode -eq 'SignRelease') { return }
  $CompanionApk = Join-Path $SignedOutputDirectory 'agus-companion-release.apk'
  $ReviewedFixture = Join-Path $SignedOutputDirectory 'agus-reviewed-fixture.apk'
}
if (!$FunctionZip -or !$FunctionSha256 -or !$CompanionApk -or $ExpectedActiveDeployment -lt 1) {
  throw 'Provide the verified Function ZIP, signed Companion and current Neon deployment ID.'
}
$origin = 'https://agusai.grindcity.app'
$package = 'app.agus.companion'
$functionUrl = 'https://console.neon.tech/api/v2/projects/old-fog-27608369/branches/br-super-firefly-bgzy7s7x/functions/mobileinfra'
$relation = 'delegate_permission/common.handle_all_urls'
Add-Type -AssemblyName System.Net.Http
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Confirm-Bundle([string]$Path, [string]$Sha256) {
  $file = (Get-Item -LiteralPath $Path).FullName
  if ((Get-FileHash -LiteralPath $file).Hash -ne $Sha256) { throw 'Function ZIP SHA-256 mismatch.' }
  $zip = [IO.Compression.ZipFile]::OpenRead($file)
  try {
    if ($zip.Entries.Count -ne 1 -or $zip.Entries[0].FullName -ne 'index.mjs' -or !$zip.Entries[0].Length) {
      throw 'Expected a Function ZIP containing only index.mjs.'
    }
  } finally { $zip.Dispose() }
  return $file
}

function Get-NeonKey {
  if ($env:NEON_API_KEY) { return $env:NEON_API_KEY }
  if (Test-Path -LiteralPath $CredentialStore -PathType Leaf) {
    $secure = (Get-Content -Raw -LiteralPath $CredentialStore).Trim() | ConvertTo-SecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
      $clear = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
      if ($clear.TrimStart().StartsWith('{')) {
        $storedKey = (ConvertFrom-Json -InputObject $clear -ErrorAction Stop).NEON_API_KEY
        if ($storedKey) { return $storedKey }
      } else {
        $match = [regex]::Match($clear, '(?m)^NEON_API_KEY=([^\r\n]+)')
        if ($match.Success) { return $match.Groups[1].Value.Trim() }
      }
    } finally {
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
      Remove-Variable clear -ErrorAction SilentlyContinue
    }
  }
  $secure = Read-Host 'Existing authorized Neon API key' -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr).Trim()
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  }
}

function Get-HostedState {
  $health = $public.GetAsync("$origin/health").GetAwaiter().GetResult()
  try {
    if ([int]$health.StatusCode -ne 200) { throw 'Hosted health did not return 200.' }
    $body = ConvertFrom-Json ($health.Content.ReadAsStringAsync().GetAwaiter().GetResult())
    if ($body.ok -ne $true -or $body.persistence -ne 'postgres') { throw 'Hosted PostgreSQL is unhealthy.' }
  } finally { $health.Dispose() }
  foreach ($check in @(@('/console.html',200), @('/api/v1/projects',401))) {
    $response = $public.GetAsync("$origin$($check[0])").GetAwaiter().GetResult()
    try {
      if ([int]$response.StatusCode -ne $check[1]) { throw "Unexpected HTTP status for $($check[0])." }
    } finally { $response.Dispose() }
  }
  $links = $public.GetAsync("$origin/.well-known/assetlinks.json").GetAwaiter().GetResult()
  try {
    if ([int]$links.StatusCode -eq 404) { return }
    if ([int]$links.StatusCode -ne 200) { throw 'Unexpected App Links HTTP status.' }
    $statements = ConvertFrom-Json ($links.Content.ReadAsStringAsync().GetAwaiter().GetResult())
    foreach ($statement in $statements) {
      if ($statement.relation -contains $relation -and $statement.target.namespace -eq 'android_app' -and $statement.target.package_name -eq $package) {
        $statement.target.sha256_cert_fingerprints
      }
    }
  } finally { $links.Dispose() }
}

function Confirm-HostedPilot([bool]$Enabled) {
  $response = $public.GetAsync("$origin/api/v1/me/runtime-installations").GetAwaiter().GetResult()
  try {
    $expectedStatus = if ($Enabled) { 401 } else { 503 }
    $expectedCode = if ($Enabled) { 'unauthorized' } else { 'pilot_unavailable' }
    $body = ConvertFrom-Json ($response.Content.ReadAsStringAsync().GetAwaiter().GetResult())
    if ([int]$response.StatusCode -ne $expectedStatus -or $body.error.code -ne $expectedCode) {
      throw "Hosted native pilot did not return HTTP $expectedStatus with $expectedCode."
    }
  } finally { $response.Dispose() }
}

function Confirm-ManifestPin([string]$Path, [string]$Pin) {
  $archive = [IO.Compression.ZipFile]::OpenRead($Path)
  try {
    foreach ($entry in ($archive.Entries | Where-Object Name -Match '^classes(\d+)?\.dex$')) {
      $dex = $entry.Open()
      $bytes = [IO.MemoryStream]::new()
      try {
        $dex.CopyTo($bytes)
        if ([Text.Encoding]::ASCII.GetString($bytes.ToArray()).Contains($Pin)) { return }
      } finally { $bytes.Dispose(); $dex.Dispose() }
    }
  } finally { $archive.Dispose() }
  throw "$([IO.Path]::GetFileName($Path)) does not contain the approved workload signing pin."
}

function New-PublicBundle([string]$Template, [string]$Companion, [string]$Fixture, [string]$Destination) {
  if (Test-Path -LiteralPath $Destination) { throw 'Use a fresh public Function ZIP output path.' }
  $source = [IO.Compression.ZipFile]::OpenRead($Template)
  try {
    $entry = $source.GetEntry('index.mjs')
    $reader = [IO.StreamReader]::new($entry.Open())
    try { $code = $reader.ReadToEnd() } finally { $reader.Dispose() }
  } finally { $source.Dispose() }
  foreach ($part in @(
    @{ marker = '__AGUS_SIGNED_COMPANION_BASE64__'; file = $Companion; limit = 12582912 },
    @{ marker = '__AGUS_REVIEWED_FIXTURE_BASE64__'; file = $Fixture; limit = 2000000 })) {
    if ([regex]::Matches($code, $part.marker).Count -ne 1 -or (Get-Item -LiteralPath $part.file).Length -gt $part.limit) {
      throw 'The public Function template or its signed input is invalid.'
    }
    $code = $code.Replace($part.marker, [Convert]::ToBase64String([IO.File]::ReadAllBytes($part.file)))
  }
  $archive = [IO.Compression.ZipFile]::Open($Destination, [IO.Compression.ZipArchiveMode]::Create)
  try {
    $entry = $archive.CreateEntry('index.mjs', [IO.Compression.CompressionLevel]::Optimal)
    $writer = [IO.StreamWriter]::new($entry.Open(), [Text.UTF8Encoding]::new($false))
    try { $writer.Write($code) } finally { $writer.Dispose() }
  } finally { $archive.Dispose() }
  return (Get-Item -LiteralPath $Destination).FullName
}

function Confirm-PublicApk([string]$Apk) {
  $response = $public.GetAsync("$origin/downloads/agus.apk").GetAwaiter().GetResult()
  try {
    if (![bool]$response.IsSuccessStatusCode -or $response.Content.Headers.ContentType.MediaType -ne 'application/vnd.android.package-archive') {
      throw 'The permanent website APK URL did not return the Android package.'
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $actualHash = [BitConverter]::ToString($sha.ComputeHash($response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())).Replace('-','') }
    finally { $sha.Dispose() }
    if ($actualHash -ne (Get-FileHash -LiteralPath $Apk).Hash) { throw 'The hosted APK differs from the verified signed release.' }
  } finally { $response.Dispose() }
}

function Get-ActiveFunction {
  $response = $neon.GetAsync($functionUrl).GetAwaiter().GetResult()
  try {
    if (!$response.IsSuccessStatusCode) { throw "Neon function lookup returned HTTP $([int]$response.StatusCode)." }
    $data = ConvertFrom-Json ($response.Content.ReadAsStringAsync().GetAwaiter().GetResult())
    if ($data.function) { return $data.function }
    return $data
  } finally { $response.Dispose() }
}

function Publish-Function([string]$Zip, [hashtable]$Bindings) {
  $content = [Net.Http.MultipartFormDataContent]::new()
  try {
    if ($Zip) {
      $part = [Net.Http.ByteArrayContent]::new([IO.File]::ReadAllBytes($Zip))
      $part.Headers.ContentType = [Net.Http.Headers.MediaTypeHeaderValue]::new('application/zip')
      $content.Add($part, 'zip', 'function.zip')
      $content.Add([Net.Http.StringContent]::new('nodejs24'), 'runtime')
    }
    $content.Add([Net.Http.StringContent]::new((ConvertTo-Json -InputObject $Bindings -Compress)), 'environment')
    $response = $neon.PostAsync("$functionUrl/deployments", $content).GetAwaiter().GetResult()
    try {
      if (!$response.IsSuccessStatusCode) { throw "Neon deploy request returned HTTP $([int]$response.StatusCode)." }
      $data = ConvertFrom-Json ($response.Content.ReadAsStringAsync().GetAwaiter().GetResult())
      if ($data.deployment) { $data = $data.deployment }
      if (!$data.id) { throw 'Neon did not return a deployment ID. Check the owner console before retrying.' }
      return [int]$data.id
    } finally { $response.Dispose() }
  } finally { $content.Dispose() }
}

function Wait-Deployment([int]$Id, [string[]]$RetainedBindings) {
  $until = [DateTime]::UtcNow.AddMinutes(5)
  do {
    $status = Get-ActiveFunction
    $latest = $status.current_deployment
    if (!$latest) { $latest = $status.latest_deployment }
    if ($latest.id -gt $Id) { throw "A newer deployment is present. Review deployment $Id in the owner console." }
    if ($latest.id -eq $Id -and $latest.status -eq 'failed') { throw "Neon deployment $Id failed." }
    if ($status.active_deployment.id -eq $Id -and $status.active_deployment.status -eq 'completed') {
      foreach ($name in $RetainedBindings) {
        if ($status.active_deployment.environment -notcontains $name) { throw "Deployment $Id lost the $name binding." }
      }
      return
    }
    Start-Sleep -Seconds 5
  } while ([DateTime]::UtcNow -lt $until)
  throw "Timed out waiting for deployment $Id. Check the owner console before retrying."
}

$bundle = Confirm-Bundle $FunctionZip $FunctionSha256
$rollback = if ($Mode -eq 'NeonPreview' -or ($Mode -eq 'PublicRelease' -and $Activate)) {
  if (!$RollbackZip -or !$RollbackSha256) { throw 'The Neon bundle replacement requires the exact reviewed rollback ZIP.' }
  Confirm-Bundle $RollbackZip $RollbackSha256
}
$apk = (Get-Item -LiteralPath $CompanionApk).FullName
$tools = Join-Path $AndroidSdk 'build-tools/35.0.0'
$apkOutput = & (Join-Path $tools 'apksigner.bat') verify --print-certs $apk
if ($LASTEXITCODE -ne 0) { throw 'Companion APK signature verification failed.' }
$cert = @($apkOutput | Where-Object { $_ -match '^Signer #\d+ certificate SHA-256 digest: [a-fA-F0-9]{64}$' })
if ($cert.Count -ne 1) { throw 'Expected exactly one Companion APK signer.' }
$hex = ($cert[0] -split ': ')[-1].ToUpperInvariant()
$fingerprint = ([regex]::Matches($hex,'.{2}').Value -join ':')
$badging = & (Join-Path $tools 'aapt2.exe') dump badging $apk
if ($LASTEXITCODE -ne 0 -or !($badging -match "^package: name='app\.agus\.companion'") -or ($badging -match '^application-debuggable')) {
  throw 'Expected the non-debuggable AGUS Companion APK.'
}
$preview = @{}
if ($Mode -eq 'PublicRelease' -or $ReviewedFixture -or $ManifestPublicFile -or $PublisherId -ne [guid]::Empty -or $ContributorId -ne [guid]::Empty) {
  if (!$ReviewedFixture -or !$ManifestPublicFile -or ($Mode -ne 'PublicRelease' -and
      ($PublisherId -eq [guid]::Empty -or $ContributorId -eq [guid]::Empty -or $ContributorId -eq $PublisherId))) {
    throw 'Private preview requires the signed fixture, the public manifest pin and two distinct AGUS account IDs.'
  }
  $fixture = (Get-Item -LiteralPath $ReviewedFixture).FullName
  $fixtureCert = @(& (Join-Path $tools 'apksigner.bat') verify --print-certs $fixture |
    Where-Object { $_ -match '^Signer #\d+ certificate SHA-256 digest: [a-fA-F0-9]{64}$' })
  if ($LASTEXITCODE -ne 0 -or $fixtureCert.Count -ne 1 -or $fixtureCert[0] -ne $cert[0]) {
    throw 'The reviewed fixture must verify with the same signer as Companion.'
  }
  $fixtureInfo = & (Join-Path $tools 'aapt2.exe') dump badging $fixture
  if ($LASTEXITCODE -ne 0 -or !($fixtureInfo -match "^package: name='app\.agus\.preview\.fixture'") -or
      ($fixtureInfo -match '^uses-permission|^application-debuggable')) {
    throw 'Expected the non-debuggable, permissionless AGUS workload fixture.'
  }
  $fixtureManifest = & (Join-Path $tools 'aapt2.exe') dump xmltree --file AndroidManifest.xml $fixture
  if ($LASTEXITCODE -ne 0 -or !($fixtureManifest -match ':name\(0x01010003\)="\.TestActivity"') -or
      !($fixtureManifest -match ':permission\(0x01010006\)="app\.agus\.companion\.WORK_TEST"')) {
    throw 'The reviewed activity must retain the Companion signature-permission gate.'
  }
  $pin = (Get-Content -Raw -LiteralPath $ManifestPublicFile).Trim()
  @'
import { createPrivateKey, createPublicKey } from 'node:crypto';
try {
  const key = createPrivateKey({ key: Buffer.from(process.env.AGUS_NATIVE_MANIFEST_PKCS8 ?? '', 'base64'),
    format: 'der', type: 'pkcs8' });
  const spki = createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');
  if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1' || spki !== process.argv[2]) process.exit(1);
} catch { process.exit(1); }
'@ | & node --input-type=module - $pin
  if ($LASTEXITCODE -ne 0) { throw 'The operator manifest key does not match the approved P-256 public pin.' }
  Confirm-ManifestPin $apk $pin
  Confirm-ManifestPin $fixture $pin
  $entry = @{
    sha256 = (Get-FileHash -LiteralPath $fixture).Hash.ToLowerInvariant()
    signerSha256 = $hex.ToLowerInvariant()
    packageName = 'app.agus.preview.fixture'
    component = '.TestActivity'
    publisherId = $PublisherId.ToString()
  }
  if ($Mode -eq 'PublicRelease') {
    $packageLine = $badging | Where-Object { $_ -match "^package: name='app\.agus\.companion'" } | Select-Object -First 1
    $versionCode = [regex]::Match($packageLine, "versionCode='(\d+)'").Groups[1].Value
    if (!$versionCode -or [long]$versionCode -lt 4) { throw 'Public launch requires the signed 0.4.0 Companion or later.' }
    if ($ReviewerId -ne [guid]::Empty -and $ReviewerId -eq $PublisherId) { throw 'Publisher and dispute-review roles must use separate accounts.' }
    $preview = @{
      AGUS_PRODUCT_PILOT = 'public-demo'
      AGUS_NATIVE_PHYSICAL_PREVIEW = '1'
      AGUS_NATIVE_MANIFEST_PKCS8 = $env:AGUS_NATIVE_MANIFEST_PKCS8
    }
    if ($PublisherId -ne [guid]::Empty) { $preview.AGUS_PILOT_PUBLISHER_IDS = $PublisherId.ToString() }
    if ($ReviewerId -ne [guid]::Empty) { $preview.AGUS_PILOT_REVIEWER_IDS = $ReviewerId.ToString() }
    if (!$SignedOutputDirectory) { throw 'Supply the directory for the signed public Function bundle.' }
    $null = New-Item -ItemType Directory -Path $SignedOutputDirectory -Force
    $bundle = New-PublicBundle $bundle $apk $fixture (Join-Path $SignedOutputDirectory 'agus-neon-public-release.zip')
    Write-Output "Packaged signed public release ZIP $((Get-FileHash -LiteralPath $bundle).Hash.ToLowerInvariant())."
  } else {
    $preview = @{
      AGUS_PRODUCT_PILOT = 'private-preview'
      AGUS_NATIVE_PHYSICAL_PREVIEW = '1'
      AGUS_PILOT_MEMBER_IDS = "$PublisherId,$ContributorId"
      AGUS_NATIVE_MANIFEST_PKCS8 = $env:AGUS_NATIVE_MANIFEST_PKCS8
      AGUS_NATIVE_REVIEWED_BUILDS = ConvertTo-Json -InputObject @($entry) -Compress
    }
  }
}
if ($Mode -notin @('NeonPreview','PublicRelease')) {
  if (!$preview.Count -or $ReviewerId -eq [guid]::Empty -or $ReviewerId -in @($PublisherId,$ContributorId)) {
    throw 'Paid launch requires reviewed APKs and three distinct accounts for the publisher, contributor and independent reviewer.'
  }
  $packageLine = $badging | Where-Object { $_ -match "^package: name='app\.agus\.companion'" } | Select-Object -First 1
  $versionCode = [regex]::Match($packageLine, "versionCode='(\d+)'").Groups[1].Value
  if (!$versionCode -or [long]$versionCode -lt 3) { throw 'Paid launch requires the signed 0.3.0 Companion release or later.' }
  $preview.AGUS_PILOT_MEMBER_IDS = "$PublisherId,$ContributorId,$ReviewerId"
  $preview.AGUS_PILOT_REVIEWER_IDS = $ReviewerId.ToString()
  $preview.AGUS_NATIVE_PHYSICAL_DEVNET = '1'
}
if ($Mode -eq 'PaidPreflight') {
  Write-Output "Paid preflight passed locally. Confirm Stockholm runtime bindings and the existing signer before starting the host."
  return
}
if (!$Activate) {
  if ($Mode -notin @('NeonPreview','PublicRelease')) { throw 'Use -Activate for the selected hosted operation, or PaidPreflight for local checks.' }
  Write-Output "Local preflight passed. Companion certificate $fingerprint. Expected rollback deployment $ExpectedActiveDeployment."
  return
}

$neon = [Net.Http.HttpClient]::new()
$publicHandler = [Net.Http.HttpClientHandler]::new()
$publicHandler.AllowAutoRedirect = $false
$public = [Net.Http.HttpClient]::new($publicHandler)
$neon.Timeout = [TimeSpan]::FromSeconds(60)
$public.Timeout = [TimeSpan]::FromSeconds(15)
try {
  $key = Get-NeonKey
  if (!$key) { throw 'The existing Neon API key is required.' }
  $neon.DefaultRequestHeaders.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $key)
  Remove-Variable key
  $before = Get-ActiveFunction
  if ($before.active_deployment.id -ne $ExpectedActiveDeployment -or $before.active_deployment.status -ne 'completed' -or
      ($before.current_deployment -and $before.current_deployment.id -ne $ExpectedActiveDeployment)) {
    throw 'Current Neon state differs from the reviewed rollback deployment.'
  }
  $retained = @($before.active_deployment.environment)
  foreach ($name in @('AGUS_DATABASE_URL','DATABASE_URL','DATABASE_URL_UNPOOLED','AGUS_GOOGLE_CALLBACK_URL','AGUS_AUTH_RETURN_URL','AGUS_GOOGLE_CLIENT_ID','AGUS_GOOGLE_CLIENT_SECRET','AGUS_RESEND_API_KEY','AGUS_SETTLEMENT_ENABLED')) {
    if ($retained -notcontains $name) { throw "The current deployment is missing $name." }
  }
  if ($Mode -notin @('NeonPreview','PublicRelease')) {
    $native = [Uri]$before.invocation_url
    if ($native.Scheme -ne 'https' -or $native.UserInfo -or $native.Query -or $native.Fragment) { throw 'The existing Neon invocation URL was not returned.' }
    function Confirm-Maintenance([string]$Base, [bool]$Enabled) {
      $response = $public.GetAsync($Base.TrimEnd('/') + '/api/v1/projects').GetAwaiter().GetResult()
      try {
        $body = ConvertFrom-Json ($response.Content.ReadAsStringAsync().GetAwaiter().GetResult())
        $status = if ($Enabled) { 503 } else { 401 }
        $code = if ($Enabled) { 'maintenance' } else { 'unauthorized' }
        if ([int]$response.StatusCode -ne $status -or $body.error.code -ne $code) {
          throw "Unexpected API readiness at $Base. Expected HTTP $status with $code."
        }
      } finally { $response.Dispose() }
    }
    function Invoke-Stockholm([string]$Phase, [string]$Bindings = '') {
      if (!$StockholmSshAlias -or !$StockholmReleaseDirectory -or !$ReleaseRevision -or $StockholmReleaseDirectory.Contains('..')) {
        throw 'Supply the existing Stockholm SSH alias, staged release directory and exact release revision.'
      }
      $ssh = (Get-Command ssh -ErrorAction Stop).Source
      $command = "sudo -n bash '$StockholmReleaseDirectory/stockholm/mobile-paid-cutover.sh' '$Phase' '$StockholmReleaseDirectory' '$ReleaseRevision'"
      if ($Bindings) {
        $Bindings | & $ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -- $StockholmSshAlias $command
      } else {
        & $ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -- $StockholmSshAlias $command
      }
      if ($LASTEXITCODE -ne 0) { throw "The Stockholm $Phase operation failed." }
    }
    if ($Mode -eq 'PauseNeon') {
      $previous = @(Get-HostedState)
      if ($previous.Count -ne 1 -or $previous[0] -ne $fingerprint) { throw 'The candidate must retain the live Companion certificate.' }
      Confirm-HostedPilot $false
      Invoke-Stockholm 'prepare' (ConvertTo-Json -InputObject $preview -Compress)
      $id = Publish-Function '' @{ AGUS_NEON_API_MAINTENANCE = '1' }
      Wait-Deployment $id ($retained + @('AGUS_NEON_API_MAINTENANCE'))
      Confirm-Maintenance $native.AbsoluteUri $true
      Confirm-Maintenance $origin $true
      Write-Output "Neon maintenance deployment $id retained the source from deployment $ExpectedActiveDeployment. Use $id for subsequent Stockholm phases."
      return
    }
    Confirm-Maintenance $native.AbsoluteUri $true
    if ($Mode -eq 'StartStockholm') {
      Confirm-Maintenance $origin $true
      if (!$env:AGUS_DEMO_PUBLISHER_TOKEN) { throw 'Load the publisher session obtained on Neon before maintenance.' }
      $publisherProbe = @{ token = $env:AGUS_DEMO_PUBLISHER_TOKEN; publisherId = $PublisherId.ToString() }
      Invoke-Stockholm 'start' (ConvertTo-Json -InputObject $publisherProbe -Compress)
      Write-Output 'Stockholm verified the existing publisher session and Devnet funding route on loopback. Apply the reviewed AGUS vhost route and then run VerifyPaid.'
    } elseif ($Mode -eq 'VerifyPaid') {
      $actual = @(Get-HostedState)
      if ($actual.Count -ne 1 -or $actual[0] -ne $fingerprint) { throw 'Stockholm returned an unexpected App Links certificate.' }
      Confirm-HostedPilot $true
      if (!$env:AGUS_DEMO_PUBLISHER_TOKEN) { throw 'Set the publisher session token in the protected operator process.' }
      $request = [Net.Http.HttpRequestMessage]::new('GET', "$origin/api/v1/campaigns")
      try {
        $request.Headers.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $env:AGUS_DEMO_PUBLISHER_TOKEN)
        $response = $public.SendAsync($request).GetAwaiter().GetResult()
        try {
          if (!$response.IsSuccessStatusCode) { throw 'Publisher cannot access the hosted campaign API.' }
          $data = ConvertFrom-Json ($response.Content.ReadAsStringAsync().GetAwaiter().GetResult())
          if ($data.fundingNetwork.cluster -ne 'devnet' -or $data.fundingNetwork.mint -ne '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU' -or
              $data.fundingNetwork.genesis -ne 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' -or $data.fundingNetwork.decimals -ne 6) {
            throw 'The hosted campaign API has no approved Devnet USDC settlement route.'
          }
        } finally { $response.Dispose() }
      } finally { $request.Dispose() }
      Write-Output 'Hosted private preview presents the approved Devnet USDC funding route.'
    } elseif ($Mode -eq 'StopStockholm') {
      Confirm-Maintenance $origin $true
      Invoke-Stockholm 'stop'
    } elseif ($Mode -eq 'ResumeNeon') {
      Confirm-Maintenance $origin $true
      Invoke-Stockholm 'confirm-stopped'
      $id = Publish-Function '' @{ AGUS_NEON_API_MAINTENANCE = '0' }
      Wait-Deployment $id $retained
      Confirm-Maintenance $native.AbsoluteUri $false
      Confirm-HostedPilot $false
      Write-Output "Neon resumed on deployment $id using the same source bundle."
    }
    return
  }
  if ($retained -contains 'AGUS_CAMPAIGN_SETTLEMENT_CLUSTER' -or $retained -contains 'AGUS_CAMPAIGN_SETTLEMENT_AUTOMATIC') {
    throw 'Existing campaign settlement settings require a separate reviewed cutover.'
  }
  if (@($preview.Keys | Where-Object { $retained -contains $_ }).Count) {
    throw 'Private preview bindings already exist. Use a separately reviewed update that preserves them.'
  }
  $previousCert = @(Get-HostedState)
  if ($previousCert.Count -gt 1 -or ($retained -contains 'AGUS_ANDROID_CERT_SHA256' -and $previousCert.Count -ne 1)) {
    throw 'Existing App Links settings cannot be reconstructed from the live response.'
  }
  if ($preview.Count) {
    if ($previousCert.Count -ne 1 -or $previousCert[0] -ne $fingerprint) {
      throw 'The private preview requires the existing live Companion certificate.'
    }
    Confirm-HostedPilot $false
  }
  $desired = @{
    AGUS_ANDROID_CERT_SHA256 = $fingerprint
  }
  foreach ($name in $preview.Keys) { $desired[$name] = $preview[$name] }
  $id = Publish-Function $bundle $desired
  Write-Output "Neon accepted deployment $id."
  try {
    Wait-Deployment $id ($retained + @($desired.Keys))
    $actual = @(Get-HostedState)
    if ($actual.Count -ne 1 -or $actual[0] -ne $fingerprint) { throw 'Hosted App Links fingerprint does not match the signed Companion.' }
    if ($preview.Count) { Confirm-HostedPilot $true }
    if ($Mode -eq 'PublicRelease') { Confirm-PublicApk $apk }
    Write-Output "Deployment $id verified with PostgreSQL, console HTTP 200, projects HTTP 401, and matching App Links."
  } catch {
    $state = Get-ActiveFunction
    if ($state.active_deployment.id -ne $id -or ($state.current_deployment -and $state.current_deployment.id -ne $id)) {
      throw "Deployment $id was not positively identified as the only active update. Inspect the owner console before retrying."
    }
    $desired.AGUS_ANDROID_CERT_SHA256 = if ($previousCert.Count) { $previousCert[0] } else { '' }
    foreach ($name in $preview.Keys) { $desired[$name] = '' }
    $rollbackId = Publish-Function $rollback $desired
    Wait-Deployment $rollbackId $retained
    $restored = @(Get-HostedState)
    if (($restored -join ',') -ne ($previousCert -join ',')) { throw "Rollback $rollbackId did not restore the prior App Links response." }
    if ($preview.Count) { Confirm-HostedPilot $false }
    throw "Activation failed verification. Rollback $rollbackId passed hosted checks."
  }
} finally {
  $neon.Dispose()
  $public.Dispose()
}
