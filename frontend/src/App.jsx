import { lazy, Suspense } from 'react';
import { useRoute } from './lib/router';
import Shell from './components/Shell';
import Landing from './screens/Landing';

// Heavy screens load on demand — the initial bundle stays small.
const Donate = lazy(() => import('./screens/Donate'));
const NeedsBoard = lazy(() => import('./screens/NeedsBoard'));
const HomePublic = lazy(() => import('./screens/HomePublic'));
const PledgeReceipt = lazy(() => import('./screens/PledgeReceipt'));
const MyPledges = lazy(() => import('./screens/MyPledges'));
const HomeDashboard = lazy(() => import('./screens/HomeDashboard'));
const RegisterHome = lazy(() => import('./screens/RegisterHome'));
const HomeLogin = lazy(() => import('./screens/HomeLogin'));
const Admin = lazy(() => import('./screens/Admin'));
const NotFound = lazy(() => import('./screens/NotFound'));

export default function App() {
  const route = useRoute();
  const [first, a, b] = route.parts;
  let screen;
  if (!first) screen = <Landing />;
  else if (first === 'donate') screen = <Donate key={JSON.stringify(route.query)} query={route.query} />;
  else if (first === 'needs') screen = <NeedsBoard query={route.query} />;
  else if (first === 'homes' && a) screen = <HomePublic receiverId={a} />;
  else if (first === 'pledge' && a && b) screen = <PledgeReceipt receiverId={a} pledgeId={b} code={route.query.code} />;
  else if (first === 'my-pledges') screen = <MyPledges />;
  else if (first === 'dashboard') screen = <HomeDashboard />;
  else if (first === 'register') screen = <RegisterHome />;
  else if (first === 'sign-in') screen = <HomeLogin query={route.query} />;
  else if (first === 'admin') screen = <Admin />;
  else screen = <NotFound />;
  return <Shell route={route}><Suspense fallback={null}>{screen}</Suspense></Shell>;
}
