Param(
    [Parameter(Mandatory)][string]$SubscriptionId,
    [switch]$Prune
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
Set-Location (Split-Path $PSScriptRoot)
$UploadedCount = 0
$UnchangedCount = 0
$RemovedCount = 0

#Functions
Function Get-BlobURL {
    Param([string]$Name)

    $EncodedName = ($Name.Split("/") | ForEach-Object { [uri]::EscapeDataString($_) }) -join "/"
    Return "$($LibraryURL)/$($EncodedName)?$($SasToken)"
}

Function Send-Blob {
    Param([string]$Path, [string]$Name, [string]$ContentType, [string]$CacheControl)

    $Headers = @{
        "x-ms-version"            = "2021-12-02"
        "x-ms-blob-type"          = "BlockBlob"
        "x-ms-blob-cache-control" = $CacheControl
    }
    #-InFile treats square brackets as wildcards, so escape the path
    Invoke-WebRequest -Method Put -Uri (Get-BlobURL $Name) -Headers $Headers -ContentType $ContentType -InFile ([WildcardPattern]::Escape($Path)) -MaximumRetryCount 3 -RetryIntervalSec 5 | Out-Null
}

#Get Settings
$LibraryURL = (Get-Content "app/config.json" -Raw | ConvertFrom-Json).libraryUrl
If (-not $LibraryURL) {
    Throw "Run Setup-Azure.ps1 first"
}
$Source = (Get-Content "settings.local.json" -Raw | ConvertFrom-Json).source
$StorageAccount = ([uri]$LibraryURL).Host.Split(".")[0]

#Build Catalogue
node tools/build-library.mjs
If ($LASTEXITCODE -ne 0) {
    Throw "The catalogue was not built cleanly, so nothing was uploaded"
}
$Catalogue = Get-Content "library/catalogue.json" -Raw | ConvertFrom-Json
$Booklets = @($Catalogue.sets.booklets)
If ($Booklets.Count -eq 0) {
    Throw "No PDFs found, so nothing was uploaded"
}

#Get Existing Blobs
$Expiry = (Get-Date).ToUniversalTime().AddHours(6).ToString("yyyy-MM-ddTHH:mmZ")
$SasToken = az storage container generate-sas --name library --account-name $StorageAccount --subscription $SubscriptionId --auth-mode key --permissions cwdl --expiry $Expiry --https-only --only-show-errors --output tsv
If ($LASTEXITCODE -ne 0) {
    Throw "Could not get upload access to $($StorageAccount)"
}
$BlobsJSON = az storage blob list --container-name library --account-name $StorageAccount --subscription $SubscriptionId --auth-mode key --num-results "*" --only-show-errors --output json
If ($LASTEXITCODE -ne 0) {
    Throw "Could not list the files in $($StorageAccount)"
}
$Existing = @{}
ForEach ($Blob in ($BlobsJSON | ConvertFrom-Json)) {
    $Existing[$Blob.name] = $Blob
}

#Upload PDFs and covers that are new or changed
$Wanted = @{ "catalogue.json" = $true }
ForEach ($Booklet in $Booklets) {
    $Files = @(
        @{ Path = (Join-Path $Source $Booklet.file); Name = "pdfs/$($Booklet.file)"; ContentType = "application/pdf" }
        @{ Path = "library/$($Booklet.cover)"; Name = $Booklet.cover; ContentType = "image/jpeg" }
    )
    ForEach ($File in $Files) {
        $Wanted[$File.Name] = $true
        $Item = Get-Item -LiteralPath $File.Path
        $Blob = $Existing[$File.Name]
        If ($null -ne $Blob -and $Blob.properties.contentLength -eq $Item.Length -and ([datetime]$Blob.properties.lastModified).ToUniversalTime() -gt $Item.LastWriteTimeUtc) {
            $UnchangedCount++
            Continue
        }

        Write-Output "Uploading $($File.Name)"
        Send-Blob -Path $Item.FullName -Name $File.Name -ContentType $File.ContentType -CacheControl "public, max-age=31536000"
        $UploadedCount++
    }
}

#The catalogue goes last so the site never lists a file that is not there yet
Send-Blob -Path (Resolve-Path "library/catalogue.json").Path -Name "catalogue.json" -ContentType "application/json" -CacheControl "no-cache"

#Find files that are no longer in the source folder
$Extra = @($Existing.Keys | Where-Object { -not $Wanted.ContainsKey($_) })
ForEach ($Name in $Extra) {
    If ($Prune) {
        Invoke-WebRequest -Method Delete -Uri (Get-BlobURL $Name) -Headers @{ "x-ms-version" = "2021-12-02" } | Out-Null
        $RemovedCount++
    }
    Else {
        Write-Output "No longer in the source folder (use -Prune to remove): $($Name)"
    }
}

Write-Output "Library published."
Write-Output "Uploaded: $($UploadedCount)"
Write-Output "Unchanged: $($UnchangedCount)"
Write-Output "Removed: $($RemovedCount)"
