Param(
    [Parameter(Mandatory)][string]$SubscriptionId,
    [string]$ResourceGroup = "rg-lego-instructions",
    [string]$SiteName = "lego-instructions",
    [string]$Location = "eastus2",
    [string]$StorageAccount,
    [string]$CustomDomain
)

$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot)
$ConfigPath = "app/config.json"

#Functions
Function Invoke-Az {
    $Result = & az @args --subscription $SubscriptionId --only-show-errors
    If ($LASTEXITCODE -ne 0) {
        Throw "Azure CLI failed: az $($args[0..2] -join ' ')"
    }

    Return $Result
}

#Reuse the storage account from the last deployment, or make up a unique name
$Config = Get-Content $ConfigPath -Raw | ConvertFrom-Json
If (-not $StorageAccount) {
    If ($Config.libraryUrl) {
        $StorageAccount = ([uri]$Config.libraryUrl).Host.Split(".")[0]
    }
    Else {
        $StorageAccount = "legobooks$(Get-Random -Minimum 10000000 -Maximum 99999999)"
    }
}

#Create Resources
Write-Output "Creating resources in $($ResourceGroup)..."
Invoke-Az group create --name $ResourceGroup --location $Location --output none
Invoke-Az storage account create --name $StorageAccount --resource-group $ResourceGroup --location $Location --sku Standard_LRS --kind StorageV2 --access-tier Hot --allow-blob-public-access true --min-tls-version TLS1_2 --https-only true --output none

#Remember the name straight away so a failed run can be repeated without making a second account
@{ libraryUrl = "https://$($StorageAccount).blob.core.windows.net/library" } | ConvertTo-Json | Set-Content $ConfigPath

#Without a default version, Azure does not advertise range support and whole PDFs get downloaded
Invoke-Az storage account blob-service-properties update --account-name $StorageAccount --resource-group $ResourceGroup --default-service-version "2021-12-02" --output none
Invoke-Az storage container create --name library --account-name $StorageAccount --auth-mode key --public-access blob --output none
Invoke-Az staticwebapp create --name $SiteName --resource-group $ResourceGroup --location $Location --sku Free --output none
$SiteHost = Invoke-Az staticwebapp show --name $SiteName --resource-group $ResourceGroup --query defaultHostname --output tsv

#Let the site read from storage
$Origins = @("https://$($SiteHost)")
If ($CustomDomain) {
    $Origins += "https://$($CustomDomain)"
}
Invoke-Az storage cors clear --services b --account-name $StorageAccount --output none
Invoke-Az storage cors add --services b --methods GET HEAD OPTIONS --origins @Origins --allowed-headers "*" --exposed-headers "*" --max-age 3600 --account-name $StorageAccount --output none

Write-Output "Azure is ready. The site will be at https://$($SiteHost)"
Write-Output "Storage account: $($StorageAccount)"
Write-Output "Next: add the deployment token to GitHub, then commit app/config.json and push. See README.md."
