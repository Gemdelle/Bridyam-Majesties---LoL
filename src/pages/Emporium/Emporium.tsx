import { useEffect, useState, type CSSProperties } from 'react';
import styles from './Emporium.module.scss';
import { useLanguage } from '../../contexts/LanguageContext';
import { cleanAccountName } from '../../services/skinsService';
import {
  emporiumKey,
  getEmporiumState,
  refreshEmporium,
  setEmporiumHasSkin,
  setEmporiumOwned,
  subscribeEmporium,
} from '../../services/emporiumService';
import { assetUrl } from '../../utils/assetUrl';
import { playClickSound } from '../../utils/soundUtils';

const DEADLINE = new Date(2027, 0, 7);
const DAY_MS = 24 * 60 * 60 * 1000;

const COPY = {
  en: {
    item: 'Caitlyn chroma',
    until: 'Until January 7',
    days: (n: number) => (n === 1 ? '1 day left' : `${n} days left`),
    today: 'Last day',
    ended: 'Ended',
    owned: 'purchased',
    loading: '',
    saving: 'Saving…',
    shared: 'Saved for everyone',
    local: 'Saved in this browser only',
    error: 'Could not sync. Retry',
    check: (name: string) => `${name} has the Caitlyn chroma`,
    legend: 'Already has a skin, optional for now',
    skinOn: 'Already has a skin. Click to unmark',
    skinOff: 'Mark as already has a skin',
    skin: (name: string) => `${name} already has a skin`,
  },
  es: {
    item: 'Croma de Caitlyn',
    until: 'Hasta el 7 de enero',
    days: (n: number) => (n === 1 ? 'Queda 1 día' : `Quedan ${n} días`),
    today: 'Último día',
    ended: 'Finalizado',
    owned: 'comprados',
    loading: '',
    saving: 'Guardando…',
    shared: 'Guardado para todos',
    local: 'Guardado solo en este navegador',
    error: 'No se pudo sincronizar. Reintentar',
    check: (name: string) => `${name} tiene el croma de Caitlyn`,
    legend: 'Ya tiene skin, por ahora es opcional',
    skinOn: 'Ya tiene skin. Clic para desmarcar',
    skinOff: 'Marcar que ya tiene skin',
    skin: (name: string) => `${name} ya tiene skin`,
  },
};

const daysLeft = () => {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((DEADLINE.getTime() - today.getTime()) / DAY_MS);
};

const Emporium = () => {
  const { language } = useLanguage();
  const copy = COPY[language];
  const [state, setState] = useState(getEmporiumState);

  useEffect(() => {
    const unsubscribe = subscribeEmporium(setState);
    setState(getEmporiumState());
    void refreshEmporium();
    const onFocus = () => void refreshEmporium();
    window.addEventListener('focus', onFocus);
    return () => {
      unsubscribe();
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const { accounts, owned, hasSkin, sync } = state;
  const total = accounts.length;
  const count = accounts.filter((name) => owned.has(emporiumKey(name))).length;
  const columns = total > 60 ? 6 : 5;
  const rows = Math.max(1, Math.ceil(total / columns));
  const left = daysLeft();
  const portrait = assetUrl('images/emporium/caitlyn.png');
  const pet = assetUrl('images/emporium/pettlewyn.png');

  return (
    <div className={styles.page}>
      <main className={styles.container}>
        <header className={styles.header}>
          <img
            className={styles.header__art}
            src={assetUrl('images/emporium/caitlyn-splash.jpg')}
            alt=""
          />
          <div className={styles.header__title}>
            <h1>Emporium</h1>
            <p>{copy.item}</p>
            <span className={styles.legend}>
              <img src={pet} alt="" />
              {copy.legend}
            </span>
          </div>

          <div className={styles.header__stats}>
            <div className={styles.deadline}>
              <img src={assetUrl('images/lol-elements/blue-essence.png')} alt="" />
              <div>
                <strong>{left > 0 ? copy.days(left) : left === 0 ? copy.today : copy.ended}</strong>
                <span>{copy.until}</span>
              </div>
            </div>
            <div className={styles.progress}>
              <div className={styles.progress__label}>
                <strong>
                  {count} / {total}
                </strong>
                <span>{copy.owned}</span>
              </div>
              <div className={styles.progress__bar}>
                <div style={{ width: total ? `${(count / total) * 100}%` : 0 }} />
              </div>
              <div className={styles.sync} role="status">
                {sync === 'error' ? (
                  <button type="button" onClick={() => void refreshEmporium()}>
                    {copy.error}
                  </button>
                ) : (
                  copy[sync]
                )}
              </div>
            </div>
          </div>
        </header>

        <div
          className={styles.grid}
          style={{ '--cols': columns, '--rows': rows } as CSSProperties}
        >
          {accounts.map((username) => {
            const key = emporiumKey(username);
            const checked = owned.has(key);
            const skin = hasSkin.has(key);
            const name = cleanAccountName(username);
            const toggle = () => {
              playClickSound();
              setEmporiumOwned(username, !checked);
            };
            return (
              <div
                key={username}
                className={`${styles.card} ${checked ? styles.card__owned : skin ? styles.card__skin : ''}`}
                onClick={toggle}
              >
                <span className={styles.portrait}>
                  <img src={portrait} alt="" draggable={false} />
                </span>
                <span className={styles.name} title={username}>
                  {name}
                </span>
                <button
                  type="button"
                  className={`${styles.pet} ${skin ? styles.pet__on : ''}`}
                  aria-pressed={skin}
                  aria-label={copy.skin(name)}
                  title={skin ? copy.skinOn : copy.skinOff}
                  onClick={(event) => {
                    event.stopPropagation();
                    playClickSound();
                    setEmporiumHasSkin(username, !skin);
                  }}
                >
                  <img src={pet} alt="" draggable={false} />
                </button>
                <input
                  type="checkbox"
                  className={styles.checkbox}
                  checked={checked}
                  aria-label={copy.check(name)}
                  onClick={(event) => event.stopPropagation()}
                  onChange={toggle}
                />
              </div>
            );
          })}
        </div>
      </main>
    </div>
  );
};

export default Emporium;
