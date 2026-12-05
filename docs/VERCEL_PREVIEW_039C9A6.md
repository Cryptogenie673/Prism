# Vercel Preview for candidate 039c9a6

## Status

Preview creation is pending confirmation that the browser-facing RPC value is separate from the private smoke-runner credential and restricted to Preview use. Vite embeds `VITE_DEVNET_RPC` in browser JavaScript. The five required Vercel variables are present for Preview. Their values were not retrieved.

| Field | Verified value |
| --- | --- |
| Approved commit | `039c9a6d88e3f15d786bcfff91f8d408ea84a785` |
| Target | Existing `fuzzy-markets` Vercel project, Preview |
| Preview URL | Pending. No deployment was created in this attempt. |
| Manual source snapshot | 79 tracked files from the approved commit. Git archive SHA-256 `08e706098a0c622a52a46a8c499af53b7a6a756d649963fe5771853896e8f1c4`. Archive excludes Git metadata, local environment files, and wallet files. |
| Production baseline | `fuzzy-markets.vercel.app` pointed to Ready deployment `dpl_13Wkzvb4SZQ7JSadNxfnVfC8d7YN`. Production settings were not changed. |
| Hosted validation | Pending Preview. Same-origin price responses, real Binance and Kraken candles, and five-minute live settlement remain unverified on Vercel. |

## Verify the Preview RPC credential privately

1. Open the [Vercel environment settings](https://vercel.com/fuzzy-markets/fuzzy-markets/settings/environment-variables) and identify the value of `VITE_DEVNET_RPC` effective for Preview. Compare the API key from that value with the key privately used in `DEVNET_SMOKE_RPC_URL`. Check the key rather than the hostname or full URL. Both may use the same host. Use only the authorized dashboards and local secret store for this comparison. Record only **distinct**, **same**, or **unable to verify**.
2. Open [Helius](https://dashboard.helius.dev/) and select **RPCs → Access Control Rules** for the browser credential. Confirm **Allowed Domains** is configured for an intended Preview host. If restrictions are shared across that Helius project, use a separate project for the browser credential where available. When the new Preview URL is assigned, add its exact hostname before testing browser RPC. Avoid a broad Vercel wildcard. [Helius key protection documentation](https://www.helius.dev/docs/rpc/protect-your-keys)
3. If the values match or cannot be verified as distinct, create a separate Devnet credential for Preview. Update only the Preview value in Vercel. If the original entry covers both environments, preserve its existing Production value and separate the Preview scope before adding the new value. Keep the private runner credential in its secret manager. If your plan or endpoint does not offer suitable restrictions, leave Preview paused.
4. Report only whether the credentials are distinct and the Preview domain restriction is enabled. Keep the endpoint URLs and keys out of chat, screenshots, Git, and command logs.

### Optional masked comparison on Windows

In a private PowerShell window with transcription off, run the following and enter each URL only into its masked prompt. The comparison runs locally and performs no network requests. It does not test the separate domain restriction.

```powershell
& {
    function Read-RpcKey([string] $Prompt) {
        $masked = Read-Host $Prompt -AsSecureString
        $pointer = [IntPtr]::Zero
        try {
            $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($masked)
            $uri = [uri] [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
            if ($uri.Scheme -ne 'https' -or $uri.Host -ne 'devnet.helius-rpc.com' -or $uri.UserInfo) { throw 'Unexpected endpoint' }
            $parts = [regex]::Matches($uri.Query, '[?&]api-key=([^&]+)')
            if ($parts.Count -ne 1) { throw 'Expected one API key' }
            [uri]::UnescapeDataString($parts[0].Groups[1].Value)
        } finally {
            if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
            $masked.Dispose()
        }
    }
    try {
        $previewKey = Read-RpcKey 'Preview RPC URL'
        $runnerKey = Read-RpcKey 'Private smoke-runner RPC URL'
        if ($previewKey -ceq $runnerKey) { 'Same keys' } else { 'Distinct keys' }
    } catch {
        'Unable to verify key separation'
    }
}
```

## Local browser baseline

Chrome ran the exact candidate in a loopback Vite server. The browser intercepted the price routes with an outage fixture. Markets rendered the unavailable opening state, Portfolio opened, Analysis showed the Trading Helper, and Practice completed a wallet-free simulated prediction and payout. All four views rendered at 1280×900 and 390×844 without horizontal overflow or uncaught page errors. These captures document the local outage path.

| View | Desktop | Mobile |
| --- | --- | --- |
| Markets | [Screenshot](evidence/preview-039c9a6-local/desktop-markets.png) | [Screenshot](evidence/preview-039c9a6-local/mobile-markets.png) |
| Portfolio | [Screenshot](evidence/preview-039c9a6-local/desktop-portfolio.png) | [Screenshot](evidence/preview-039c9a6-local/mobile-portfolio.png) |
| Analysis | [Screenshot](evidence/preview-039c9a6-local/desktop-analysis.png) | [Screenshot](evidence/preview-039c9a6-local/mobile-analysis.png) |
| Practice | [Screenshot](evidence/preview-039c9a6-local/desktop-practice.png) | [Screenshot](evidence/preview-039c9a6-local/mobile-practice.png) |
