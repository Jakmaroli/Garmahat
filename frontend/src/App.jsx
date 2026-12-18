import { useRoute } from './lib/router';
import Shell from './components/Shell';
import Landing from './screens/Landing';
import Donate from './screens/Donate';
import NeedsBoard from './screens/NeedsBoard';
import HomePublic from './screens/HomePublic';
import PledgeReceipt from './screens/PledgeReceipt';
import MyPledges from './screens/MyPledges';
import HomeDashboard from './screens/HomeDashboard';
import RegisterHome from './screens/RegisterHome';
import HomeLogin from './screens/HomeLogin';
import Admin from './screens/Admin';
import NotFound from './screens/NotFound';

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
  return <Shell route={route}>{screen}</Shell>;
}
