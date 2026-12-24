# Локальный запуск приложения «Гектары». Отдаёт один файл index.html и доступен только с этого компьютера.
$ErrorActionPreference = 'Stop'
$file = Join-Path $PSScriptRoot 'index.html'
if (-not (Test-Path -LiteralPath $file)) { Write-Host 'Рядом нет index.html. Сначала распакуйте архив целиком.'; Read-Host 'Enter'; exit 1 }

$listener = $null
foreach ($port in 8765..8775) {
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://localhost:$port/")
  try { $l.Start(); $listener = $l; break } catch { $l.Close() }
}
if (-not $listener) { Write-Host 'Порты 8765-8775 заняты. Закройте другие окна «Гектары» и повторите.'; Read-Host 'Enter'; exit 1 }

$url = "http://localhost:$port/"
Write-Host "Приложение открыто: $url"
Write-Host 'Не закрывайте это окно, пока работаете. Чтобы выключить, просто закройте его.'
if (-not $env:HECTARES_NO_BROWSER) { Start-Process $url }

while ($listener.IsListening) {
  $c = $listener.GetContext()
  try {
    $r = $c.Response
    if ($c.Request.Url.AbsolutePath -in '/', '/index.html') {
      $b = [System.IO.File]::ReadAllBytes($file)
      $r.ContentType = 'text/html; charset=utf-8'
      $r.Headers.Add('Cache-Control', 'no-store')
      $r.Headers.Add('Referrer-Policy', 'no-referrer')
      $r.ContentLength64 = $b.Length
      $r.OutputStream.Write($b, 0, $b.Length)
    } else { $r.StatusCode = 404 }
    $r.Close()
  } catch { try { $c.Response.Abort() } catch { } }
}
