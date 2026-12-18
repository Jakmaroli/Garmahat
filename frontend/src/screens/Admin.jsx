import { useEffect, useMemo, useState } from 'react';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { api } from '../lib/api';
import { RECEIVER_TYPE } from '../lib/labels';
import { Count, Stagger, StaggerItem } from '../components/motion';
import './Admin.css';

const OFF_MESSAGE = 'Admin review is switched off on this server. Set ADMIN_KEY when you deploy.';

// Homes waiting for a check first: has a Darpan ID and isn't verified yet.
function rank(h) {
  if (!h.verified && h.darpanId) return 0;
  if (!h.verified) return 1;
  return 2;
}

export default function Admin() {
  const [adminKey, setAdminKey] = useState(''); // kept in memory only, gone on reload
  const [homes, setHomes] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [filter, setFilter] = useState('waiting');
  const [pending, setPending] = useState(null);
  const [notice, setNotice] = useState(null); // {status, title, description}
  const [switchedOff, setSwitchedOff] = useState(false);

  const load = () => {
    setLoadError(null);
    setHomes(null);
    api.receivers().then(setHomes).catch((err) => setLoadError(err.message));
  };
  useEffect(load, []);

  const sorted = useMemo(() => (homes ? [...homes].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)) : []), [homes]);
  const shown = filter === 'waiting' ? sorted.filter((h) => !h.verified) : sorted;
  const verifiedCount = homes ? homes.filter((h) => h.verified).length : 0;

  async function setVerified(home, verified) {
    if (!adminKey.trim()) {
      setNotice({ status: 'error', title: 'Enter the admin key first.', description: 'Type the ADMIN_KEY set on this server, then press Verify again.' });
      return;
    }
    setPending(home.receiverId);
    setNotice(null);
    try {
      const res = await api.adminVerify(home.receiverId, adminKey.trim(), verified);
      setHomes((list) => list.map((h) => (h.receiverId === home.receiverId ? res.receiver : h)));
      setNotice({ status: 'success', title: verified ? `${home.name} now shows as verified.` : `${home.name} no longer shows as verified.` });
    } catch (err) {
      if (err.status === 404 && /no route/i.test(err.message)) {
        setSwitchedOff(true);
      } else if (err.status === 401) {
        setNotice({ status: 'error', title: 'That admin key is wrong.', description: 'Check it against ADMIN_KEY on the server and try again. Nothing was changed.' });
      } else if (err.status === 404) {
        setNotice({ status: 'error', title: `${home.name} isn't on the server any more.`, description: 'Reload the list to see the current homes.' });
      } else {
        setNotice({ status: 'error', title: "That didn't save.", description: err.message });
      }
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="admin">
      <header className="page-head">
        <h1>Review homes</h1>
        <p>Check each home's NGO Darpan ID before you mark it verified. Donors see the verified mark next to the home's name.</p>
      </header>

      {switchedOff && <Banner status="warning" title={OFF_MESSAGE} />}

      <section className="admin__key">
        <TextInput label="Admin key" type="password" value={adminKey} onChange={setAdminKey} autoComplete="off" hasSpellCheck={false}
          description="The ADMIN_KEY set on this server. It stays in this tab only and is forgotten when you reload." width="22rem" />
        <p className="admin__darpan">
          Check the ID on the NGO Darpan public search before verifying: <a className="link" href="https://ngodarpan.gov.in" target="_blank" rel="noopener noreferrer">ngodarpan.gov.in</a>.
          The name and address there should match the home.
        </p>
      </section>

      <section className="admin__list" aria-labelledby="admin-list-title" aria-busy={!homes && !loadError}>
        <div className="admin__bar">
          <h2 id="admin-list-title">
            {homes ? (<><Count value={verifiedCount} className="figure admin__fig" /> <span className="admin__of">of {homes.length} homes verified</span></>) : 'Homes'}
          </h2>
          <SegmentedControl label="Show" value={filter} onChange={setFilter} size="sm">
            <SegmentedControlItem value="waiting" label="Not verified" />
            <SegmentedControlItem value="all" label="All homes" />
          </SegmentedControl>
        </div>

        {notice && <Banner status={notice.status} title={notice.title} description={notice.description} isDismissable onDismiss={() => setNotice(null)} />}

        {loadError ? (
          <Banner status="error" title="We couldn't load the homes." description={`${loadError} Check that the API is running, then try again.`}
            endContent={<Button label="Try again" size="sm" onClick={load} />} />
        ) : !homes ? (
          <div className="admin__rows">{[0, 1, 2, 3].map((i) => <div className="arow" key={i}><Skeleton height={48} /></div>)}</div>
        ) : !shown.length ? (
          <EmptyState title={filter === 'waiting' ? 'Every home is verified' : 'No homes yet'}
            description={filter === 'waiting' ? 'New homes appear here when they register.' : 'Homes appear here when they register.'}
            actions={filter === 'waiting' ? <Button label="Show all homes" onClick={() => setFilter('all')} /> : <Button label="Reload" onClick={load} />} />
        ) : (
          <Stagger as="ul" className="admin__rows" key={filter}>
            {shown.map((h) => (
              <StaggerItem as="li" className="arow" key={h.receiverId}>
                <div className="arow__what">
                  <a className="arow__name" href={`#/homes/${h.receiverId}`}>{h.name}</a>
                  <span className="arow__meta">{RECEIVER_TYPE[h.type] || h.type} in {h.locality}, {h.city}</span>
                </div>
                <div className="arow__darpan">
                  <span className="arow__k">NGO Darpan ID</span>
                  {h.darpanId ? <span className="num">{h.darpanId}</span> : <span className="arow__none">Not given</span>}
                </div>
                <div className="arow__state">
                  <span className={h.verified ? 'arow__verified' : 'arow__unverified'}>{h.verified ? 'Verified' : 'Not verified'}</span>
                </div>
                <div className="arow__act">
                  {h.verified ? (
                    <Button label="Unverify" size="sm" isLoading={pending === h.receiverId} isDisabled={switchedOff} onClick={() => setVerified(h, false)} />
                  ) : (
                    <Button label="Verify" variant="primary" size="sm" isLoading={pending === h.receiverId} isDisabled={switchedOff} onClick={() => setVerified(h, true)} />
                  )}
                </div>
              </StaggerItem>
            ))}
          </Stagger>
        )}
      </section>
    </div>
  );
}
