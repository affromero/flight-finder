import { apiSuccess } from '@/lib/api-response';
import { prisma } from '@/lib/prisma';
import { ExpressVpnProvider } from '@/lib/scraper/vpn/expressvpn-provider';
import { expressVpnManaged } from '@/lib/scraper/vpn/expressvpn/connection';
import { MullvadVpnProvider } from '@/lib/scraper/vpn/mullvad-provider';

export async function GET() {
  const config = await prisma.extractionConfig.findFirst({ where: { id: 'singleton' } });

  const vpnProvider = config?.vpnProvider ?? 'none';
  const hasActivationCode = !!config?.vpnActivationCode;
  const isConfigured = vpnProvider === 'mullvad' || (vpnProvider === 'expressvpn' && (expressVpnManaged() || hasActivationCode));

  // Check if the sidecar is reachable
  let sidecarReachable = false;
  let connected = false;
  let countries: string[] = [];
  let error: string | null = null;
  if (isConfigured) {
    try {
      if (vpnProvider === 'mullvad') {
        const provider = new MullvadVpnProvider();
        const signal = AbortSignal.timeout(3000);
        await provider.getStatus(signal);
        countries = (await provider.listLocations(signal)).map(location => location.slice(0, 2));
        sidecarReachable = countries.length > 0;
        if (!sidecarReachable) error = 'No available Mullvad countries with supported browser profiles';
      } else {
        const provider = new ExpressVpnProvider();
        const status = await provider.checkReadiness(AbortSignal.timeout(5000));
        connected = status.connected;
        sidecarReachable = true;
      }
    } catch {
      error = 'VPN readiness could not be verified. Check the dedicated sidecar configuration and access.';
    }
  }
  if (!['none', 'expressvpn', 'mullvad'].includes(vpnProvider)) error = 'Unsupported VPN configuration';

  return apiSuccess({
    provider: vpnProvider,
    configured: isConfigured,
    sidecarRunning: sidecarReachable,
    ready: isConfigured && sidecarReachable,
    ...(vpnProvider === 'expressvpn' ? { connected } : {}),
    ...(vpnProvider === 'mullvad' ? { countries } : {}),
    ...(error ? { error } : {}),
  });
}
