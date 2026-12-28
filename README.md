# Lego Instructions

An online reader for a folder of LEGO instruction PDFs. The site runs on the Azure Static Web Apps free plan. The PDFs live in Azure Blob Storage.

## Folder layout

```
<Category>/<set number> - LEGO <Theme> - <Title> (1 of 3).pdf
```

Every PDF gets its own cover on the home page. PDFs in the same category with the same set number are linked as books of one set.

Create `settings.local.json` (not committed) to say where the PDFs are:

```json
{ "source": "\\\\server\\Lego Instructions" }
```

## Run it locally

```powershell
npm install
npm run library   # reads the PDFs, writes covers and the catalogue to library/
npm start         # http://localhost:4280
```

## Put it online

Needs PowerShell 7, Node and the Azure CLI, signed in with `az login`. Do this once:

1. Create the Azure resources. This also writes the storage address to `app/config.json`.

   ```powershell
   ./scripts/Setup-Azure.ps1 -SubscriptionId <id>
   ```

2. Copy the site's deployment token to the clipboard.

   ```powershell
   az staticwebapp secrets list --name lego-instructions --resource-group rg-lego-instructions --subscription <id> --query properties.apiKey --output tsv | Set-Clipboard
   ```

3. In the GitHub repository, open Settings > Secrets and variables > Actions, and add a secret named `AZURE_STATIC_WEB_APPS_API_TOKEN` with that value.
4. Upload the PDFs.

   ```powershell
   ./scripts/Publish-Library.ps1 -SubscriptionId <id>
   ```

5. Commit everything, including `app/config.json`, and push to `main`. The GitHub Action deploys the site.

After that, pushing a change to the app deploys it.

## Add more PDFs

Run `Publish-Library.ps1` again from a computer that can reach the PDF folder. It uploads only what is new or changed, and the site picks it up without a deployment. Add `-Prune` to remove online copies of PDFs you have deleted.

The site and the PDFs are readable by anyone who has the link. Search engines are asked not to index the site.
