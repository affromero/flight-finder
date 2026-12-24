import { SecurityScreen } from './SecurityScreen';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

export default function SecurityPage() {
  return <SecurityScreen hosted={process.env.SELF_HOSTED !== 'true'} />;
}
