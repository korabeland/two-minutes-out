// The page the iPhone app opens in Apple's sign-in sheet. It asks for a passkey every time, whoever is signed in here, and
// hands the server's code to the app. It never sees the app's sign-in, and offers no setup code.
const { startAuthentication } = window.SimpleWebAuthnBrowser;
const $ = (id) => document.getElementById(id);

const MESSAGES = {
  cancelled: 'Sign-in was cancelled.',
  offline: 'No signal. Connect to the internet, then try again.',
  passkey_refused: 'The passkey was not accepted. Try again.',
  unknown_passkey: 'This passkey no longer works here. Set up a new one in the web app first.',
};
const FAILED = 'Something went wrong. Try again.';

const challenge = new URLSearchParams(location.search).get('challenge');

async function post(path, body) {
  let response;
  try {
    response = await fetch(`/api/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('offline');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error);
  return data;
}

async function signIn() {
  $('sign-in').disabled = true;
  $('note').textContent = '';
  try {
    const optionsJSON = await post('login/options', {});
    const response = await startAuthentication({ optionsJSON });
    location.href = (await post('iphone/code', { response, challenge })).open;
  } catch (error) {
    $('note').textContent = MESSAGES[error.name === 'NotAllowedError' ? 'cancelled' : error.message] ?? FAILED;
  }
  $('sign-in').disabled = false;
}

// As in the app: the size of the text decides between two sets of sizes, and can change while the page is open.
const large = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 17 > 1.2;
new ResizeObserver(() => document.documentElement.classList.toggle('large', large())).observe($('ruler'));
const dark = matchMedia('(prefers-color-scheme: dark)');
const theme = () => document.documentElement.classList.toggle('dark', dark.matches);
dark.addEventListener('change', theme);
theme();

if (challenge) {
  $('sign-in').onclick = signIn;
  signIn();
} else {
  // Without the app's half there is nothing to send a code to.
  $('sign-in').hidden = true;
  $('ask').textContent = 'This page belongs to the iPhone app. Open the app and sign in there.';
}
