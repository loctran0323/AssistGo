// Nav scroll effect
const nav = document.getElementById('nav');
const backToTop = document.getElementById('back-to-top');
window.addEventListener('scroll', () => {
  nav.classList.toggle('scrolled', window.scrollY > 20);
  if (backToTop) backToTop.classList.toggle('visible', window.scrollY > 420);
});

// Mobile menu toggle
const hamburger = document.getElementById('hamburger');
const mobileMenu = document.getElementById('mobile-menu');
hamburger.addEventListener('click', () => {
  mobileMenu.classList.toggle('open');
});
mobileMenu.querySelectorAll('a').forEach(link => {
  link.addEventListener('click', () => mobileMenu.classList.remove('open'));
});

// Booking form submission
const form = document.getElementById('booking-form');
const success = document.getElementById('form-success');
const farePreview = document.getElementById('fare-preview');
const farePreviewValue = document.getElementById('fare-preview-value');
const draftKey = 'cp_landing_booking_draft';

function estimateFare() {
  const pickup = document.getElementById('pickup')?.value.trim() || '';
  const dropoff = document.getElementById('dropoff')?.value.trim() || '';
  const wheelchair = document.querySelector('input[value="wheelchair"]')?.checked;
  const assist = document.querySelector('input[value="assistance"]')?.checked;

  if (!pickup || !dropoff || !farePreview || !farePreviewValue) {
    if (farePreview) farePreview.style.display = 'none';
    return;
  }

  const base = 10 + Math.min(12, Math.floor((pickup.length + dropoff.length) / 8));
  const accessFee = (wheelchair ? 3 : 0) + (assist ? 2 : 0);
  farePreviewValue.textContent = `$${(base + accessFee).toFixed(2)}`;
  farePreview.style.display = 'flex';
}

function saveDraft() {
  const fields = ['first-name', 'last-name', 'phone', 'pickup', 'dropoff', 'date', 'time', 'contact-method', 'notes'];
  const draft = {};
  fields.forEach((id) => {
    const el = document.getElementById(id);
    if (el) draft[id] = el.value;
  });
  draft.checkboxes = Array.from(document.querySelectorAll('.checkbox-group input[type="checkbox"]')).map((box) => ({
    value: box.value,
    checked: box.checked,
  }));
  localStorage.setItem(draftKey, JSON.stringify(draft));
}

function restoreDraft() {
  const raw = localStorage.getItem(draftKey);
  if (!raw) return;
  const draft = JSON.parse(raw);
  Object.entries(draft).forEach(([key, value]) => {
    if (key === 'checkboxes') return;
    const el = document.getElementById(key);
    if (el && typeof value === 'string') el.value = value;
  });
  (draft.checkboxes || []).forEach((item) => {
    const box = document.querySelector(`.checkbox-group input[value="${item.value}"]`);
    if (box) box.checked = Boolean(item.checked);
  });
}

restoreDraft();
estimateFare();

['pickup', 'dropoff', 'first-name', 'last-name', 'phone', 'date', 'time', 'contact-method', 'notes'].forEach((id) => {
  const el = document.getElementById(id);
  el?.addEventListener('input', () => {
    saveDraft();
    estimateFare();
  });
  el?.addEventListener('change', () => {
    saveDraft();
    estimateFare();
  });
});

document.querySelectorAll('.checkbox-group input[type="checkbox"]').forEach((box) => {
  box.addEventListener('change', () => {
    saveDraft();
    estimateFare();
  });
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  localStorage.removeItem(draftKey);
  form.style.display = 'none';
  success.style.display = 'block';
});

// Set date input min to today
const dateInput = document.getElementById('date');
if (dateInput) {
  dateInput.min = new Date().toISOString().split('T')[0];
}

if (backToTop) {
  backToTop.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

// Smooth reveal on scroll
const observer = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      entry.target.style.opacity = '1';
      entry.target.style.transform = 'translateY(0)';
    }
  });
}, { threshold: 0.1 });

document.querySelectorAll('.step, .feature-card, .use-case').forEach(el => {
  el.style.opacity = '0';
  el.style.transform = 'translateY(24px)';
  el.style.transition = 'opacity 0.5s ease, transform 0.5s ease';
  observer.observe(el);
});
