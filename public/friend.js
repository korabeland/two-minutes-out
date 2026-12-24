// The page of a friend who has the owner's private link. What they save lives on their own phone and goes along with
// each request; the server answers from it and keeps none of it.

const KEY = 'friend';
const NOTHING = { link: null, ended: [], last: 0, routes: [], stops: [] };
/** What this phone keeps: the link's secret, those that have ended, the saved routes and stops, and the last route's number. */
function kept() {
  try {
    return { ...NOTHING, ...JSON.parse(localStorage.getItem(KEY)) };
  } catch {
    return NOTHING;
  }
}
function keep(change) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...kept(), ...change }));
  } catch {
    throw new Error('not_kept');
  }
}

function opened() {
  // Both also stand here, so that the link works in a browser that keeps nothing.
  let { link } = kept();
  const ended = new Set(kept().ended);
  let stays = false;

  function remember() {
    try {
      keep({ link, ended: [...ended] });
    } catch {}
  }
  function take(secret) {
    link = secret;
    ended.delete(secret);
    remember();
  }

  const door = {
    get link() {
      return link;
    },
    /** Why this page can ask for nothing until a new link comes, or null. */
    get shut() {
      if (!link) return 'no_link';
      return ended.has(link) ? 'link_ended' : null;
    },
    get stops() {
      return kept().stops;
    },
    /**
     * Whether to ask for the Home Screen first: on an iPhone or iPad whose browser tab this is. The app opened from there
     * starts with none of the tab's trips, and Safari clears a tab's after 7 days without a visit.
     */
    get wantsHome() {
      return navigator.standalone === false && navigator.maxTouchPoints > 0 && !stays;
    },
    stay() {
      stays = true;
    },
    /** Takes a link pasted whole, or its secret alone. */
    paste(words) {
      const [, secret] = /(?:^|#)([\w-]{43})(?:\/|$)/.exec(words.trim()) ?? [];
      if (!secret) throw new Error('bad_link');
      take(secret);
    },
    /**
     * The screen the address names, as "#route-5". The address itself always starts with the link's secret, because
     * the Home Screen keeps only the address, and may be asked for on any screen.
     */
    place() {
      const [, secret, screen] = /^#([\w-]{43})(?:\/(.*))?$/.exec(location.hash) ?? [];
      // A Home Screen icon goes on opening the address it was made with, also once a newer link was pasted.
      if (secret && secret !== link && !(link && ended.has(secret))) take(secret);
      const name = secret ? (screen ?? '') : location.hash.slice(1);
      const whole = `#${link}${name && name !== 'routes' ? `/${name}` : ''}`;
      if (link && location.hash !== whole) history.replaceState(null, '', whole);
      return `#${name}`;
    },
    /** Answers as the owner's server does, from this phone where it can. `request` reaches the server. */
    through: (request) => async (path, method = 'GET', body) => {
      const { last, routes, stops } = kept();
      const [, list, id] = /^(routes|bus\/saved)\/(.+)$/.exec(path) ?? [];
      if (path === 'routes' && method === 'GET') return { routes, stops };
      if (method === 'DELETE') {
        const left = list === 'routes' ? { routes: routes.filter((route) => route.id !== Number(id)) } : { stops: stops.filter(({ stop }) => stop !== id) };
        keep(left);
        return left;
      }
      if (door.shut) throw new Error(door.shut);
      const used = link;
      const ask = (where, how, sent, more) =>
        request(`friend/${where}`, how, sent, { ...more, credentials: 'omit', headers: { 'x-friend': used } }).catch((error) => {
          if (error.message === 'link_ended') {
            ended.add(used);
            remember();
          }
          throw error;
        });
      const saved = { last, routes, stops };
      const [what, asked] = path.split('?');
      if (what === 'board') {
        const about = new URLSearchParams(asked);
        const live = about.has('live') ? Number(about.get('live')) : undefined;
        return ask('board', 'POST', { saved, live, turned: about.has('turned') }, { read: true });
      }
      const answer = await ask(path, method, body && { saved, ...body });
      if (method === 'POST') keep(answer);
      return answer;
    },
  };
  return door;
}

/** Null on the owner's page. */
export const friend = location.pathname === '/friend' ? opened() : null;
