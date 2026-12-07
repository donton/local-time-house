// Controls coded background mood cycling and the orbitable 3D living room stage.
import { createFilmWash } from './components/film-wash.js';
import { createLivingLineStage } from './components/living-line-stage.js';

const MOODS = ['powder', 'linen', 'canary', 'sun', 'burgundy', 'forest', 'sky'];

const root = document.documentElement;
const themeColorMeta = document.querySelector('meta[name="theme-color"]');
const bgField = document.querySelector('.bg-field');
const roomStageEl = document.getElementById('room-stage');
const filmWash = bgField ? createFilmWash(bgField) : null;

const hour = Number(
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric',
    hour12: false,
  }).format(new Date())
);
let moodIdx = Math.max(0, MOODS.indexOf(
  hour >= 6 && hour < 11 ? 'sky' : hour >= 11 && hour < 16 ? 'sun' : hour >= 16 && hour < 19 ? 'forest' : 'burgundy'
));
let livingStage = null;

function setMood(mood) {
  root.dataset.mood = mood;
  const mid = getComputedStyle(root).getPropertyValue('--film-mid').trim();
  if (themeColorMeta && mid) themeColorMeta.content = mid;
  filmWash?.syncFromCSS(root);
  livingStage?.syncInkFromCSS(root);
}

if (roomStageEl) {
  livingStage = createLivingLineStage(roomStageEl);
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
setMood(MOODS[moodIdx]);
setInterval(() => {
  if (reducedMotion.matches || document.hidden) return;
  moodIdx = (moodIdx + 1) % MOODS.length;
  setMood(MOODS[moodIdx]);
}, 12000);

const signupForm = document.getElementById('signup-form');
const signupEmail = document.getElementById('signup-email');
const signupStatus = document.getElementById('signup-status');

if (signupForm && signupEmail && signupStatus) {
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  signupEmail.addEventListener('input', () => {
    signupForm.classList.remove('is-invalid');
    signupEmail.removeAttribute('aria-invalid');
    signupEmail.removeAttribute('aria-describedby');
    if (!signupStatus.hidden && !signupForm.hidden) {
      signupStatus.hidden = true;
      signupStatus.textContent = '';
    }
  });

  signupForm.addEventListener('submit', async e => {
    e.preventDefault();
    const email = signupEmail.value.trim();
    if (!emailRe.test(email)) {
      signupForm.classList.remove('is-invalid');
      void signupForm.offsetWidth;
      signupForm.classList.add('is-invalid');
      signupEmail.setAttribute('aria-invalid', 'true');
      signupEmail.setAttribute('aria-describedby', 'signup-status');
      signupStatus.textContent = 'Enter a valid email.';
      signupStatus.hidden = false;
      signupEmail.focus();
      return;
    }

    const endpoint = signupForm.dataset.endpoint?.trim();
    const btn = signupForm.querySelector('button[type="submit"]');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '…';
    }
    signupStatus.hidden = true;

    try {
      if (endpoint) {
        const res = await fetch(endpoint, {
          method: 'POST',
          body: new URLSearchParams({
            email,
            source: 'localtimehouse.com',
            userGroup: 'Website',
          }).toString(),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || data?.success === false) {
          throw new Error(data?.message || 'Request failed');
        }
      }
      signupEmail.removeAttribute('aria-invalid');
      signupEmail.removeAttribute('aria-describedby');
      signupForm.hidden = true;
      signupStatus.replaceChildren(document.createTextNode("You're in."));
      window.posthog?.capture('email_signup_completed');
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'signup-reset';
      resetBtn.setAttribute('aria-label', 'Add another email');
      resetBtn.textContent = '×';
      resetBtn.addEventListener('click', () => {
        signupEmail.value = '';
        signupEmail.removeAttribute('aria-invalid');
        signupEmail.removeAttribute('aria-describedby');
        if (btn) {
          btn.disabled = false;
          btn.textContent = '→';
        }
        signupStatus.hidden = true;
        signupStatus.replaceChildren();
        signupForm.hidden = false;
        signupEmail.focus();
      });
      signupStatus.appendChild(resetBtn);
      signupStatus.hidden = false;
    } catch {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '→';
      }
      signupEmail.setAttribute('aria-describedby', 'signup-status');
      signupStatus.textContent = 'Something went wrong, try again.';
      signupStatus.hidden = false;
    }
  });
}

// Track clicks through to the 3D model.
document.querySelector('a[href="./model.html"]')?.addEventListener('click', () => {
  window.posthog?.capture('model_opened');
});
