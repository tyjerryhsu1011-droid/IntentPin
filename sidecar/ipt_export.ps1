param(
  [Parameter(Mandatory = $true)]
  [string]$JobPath
)

$ErrorActionPreference = 'Stop'

$jobRaw = [System.IO.File]::ReadAllText($JobPath, [System.Text.Encoding]::UTF8)
$job = $jobRaw | ConvertFrom-Json
$inputPath = [string]$job.inputPath
$outputPath = [string]$job.outputPath
$displayName = if ($job.PSObject.Properties['displayName'] -and -not [string]::IsNullOrWhiteSpace([string]$job.displayName)) {
  [string]$job.displayName
} else {
  [System.IO.Path]::GetFileNameWithoutExtension($inputPath)
}

if (-not [System.IO.File]::Exists($inputPath)) {
  throw "IPT file not found: $inputPath"
}

$app = $null
$doc = $null
$fs = $null
$bw = $null

try {
  $app = New-Object -ComObject Inventor.ApprenticeServer
  $doc = $app.Open($inputPath)
  if ($null -eq $doc) {
    throw "Inventor ApprenticeServer returned null document for: $inputPath"
  }

  # Inventor 內部資料庫長度單位固定為 cm；轉回該檔案顯示單位（預設 mm = x10）
  $unitScale = 10.0
  try {
    $u = [int]$doc.UnitsOfMeasure.LengthUnits
    switch ($u) {
      11269 { $unitScale = 10.0 }            # mm
      11268 { $unitScale = 1.0 }             # cm
      11267 { $unitScale = 0.01 }            # m
      11272 { $unitScale = 1.0 / 2.54 }      # inch
      11273 { $unitScale = 1.0 / 30.48 }     # foot
      default { $unitScale = 10.0 }
    }
  } catch {
    $unitScale = 10.0
  }

  $bodies = $doc.ComponentDefinition.SurfaceBodies
  if ($null -eq $bodies -or $bodies.Count -eq 0) {
    throw "No solid/surface bodies found in IPT file."
  }

  $meshList = New-Object System.Collections.Generic.List[object]
  $fallbackBase = $displayName
  $idx = 0

  foreach ($b in $bodies) {
    $idx++
    $tol = 0.015
    try {
      $rb = $b.RangeBox
      if ($null -ne $rb) {
        $dx = [double]$rb.MaxPoint.X - [double]$rb.MinPoint.X
        $dy = [double]$rb.MaxPoint.Y - [double]$rb.MinPoint.Y
        $dz = [double]$rb.MaxPoint.Z - [double]$rb.MinPoint.Z
        $diag = [Math]::Sqrt($dx * $dx + $dy * $dy + $dz * $dz)
        if ($diag -gt 0.001) {
          $tol = [Math]::Max(0.003, [Math]::Min(0.04, $diag * 0.002))
        }
      }
    } catch {
      $tol = 0.015
    }

    $vCount = 0
    $fCount = 0
    [double[]]$vCoords = @()
    [double[]]$nVecs = @()
    [int[]]$vIndices = @()
    $b.CalculateFacets($tol, [ref]$vCount, [ref]$fCount, [ref]$vCoords, [ref]$nVecs, [ref]$vIndices)

    if ($vCount -le 0 -or $fCount -le 0) { continue }

    $bName = [string]$b.Name
    if ([string]::IsNullOrWhiteSpace($bName)) {
      $bName = if ($bodies.Count -eq 1) { $fallbackBase } else { "${fallbackBase}_Body_${idx}" }
    }

    $meshList.Add([pscustomobject]@{
      Name = $bName
      VCount = $vCount
      FCount = $fCount
      VCoords = $vCoords
      NVecs = $nVecs
      VIndices = $vIndices
    })
  }

  if ($meshList.Count -eq 0) {
    throw "IPT bodies produced 0 facets."
  }

  # 寫出緊湊二進位封包供 Node 端毫秒組裝 GLB
  # 格式: uint32 meshCount; 重複 [ uint32 nameByteLen, utf8 name, uint32 vCount, uint32 idxCount, float32[vCount*3] pos, float32[vCount*3] norm, uint32[idxCount] idx(0-based) ]
  $fs = [System.IO.File]::Open($outputPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
  $bw = New-Object System.IO.BinaryWriter($fs)
  $bw.Write([uint32]$meshList.Count)

  foreach ($m in $meshList) {
    $nameBytes = [System.Text.Encoding]::UTF8.GetBytes([string]$m.Name)
    $bw.Write([uint32]$nameBytes.Length)
    $bw.Write($nameBytes)

    $vc = [int]$m.VCount
    $ic = [int]$m.VIndices.Length
    $bw.Write([uint32]$vc)
    $bw.Write([uint32]$ic)

    $coords = $m.VCoords
    $norms = $m.NVecs
    $indices = $m.VIndices

    for ($i = 0; $i -lt ($vc * 3); $i++) {
      $bw.Write([single]([double]$coords[$i] * $unitScale))
    }
    $hasNorms = ($norms.Length -ge ($vc * 3))
    for ($i = 0; $i -lt ($vc * 3); $i++) {
      if ($hasNorms) {
        $bw.Write([single]$norms[$i])
      } else {
        $bw.Write([single]0.0)
      }
    }
    for ($i = 0; $i -lt $ic; $i++) {
      # Inventor CalculateFacets 回傳 1-based 頂點索引，轉為 0-based
      $zeroIdx = [int]$indices[$i] - 1
      if ($zeroIdx -lt 0) { $zeroIdx = 0 }
      $bw.Write([uint32]$zeroIdx)
    }
  }
}
finally {
  if ($null -ne $bw) { $bw.Dispose() }
  if ($null -ne $fs) { $fs.Dispose() }
  if ($null -ne $doc) {
    try { $doc.Close() } catch {}
    try { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($doc) | Out-Null } catch {}
  }
  if ($null -ne $app) {
    try { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) | Out-Null } catch {}
  }
}
