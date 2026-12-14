// Select the whole value of a copy-me field when it is clicked or tabbed into.
document.addEventListener('focusin', (event) => {
  if (event.target.matches?.('[data-select-on-focus]')) event.target.select();
});

// Ask before submitting any form marked with data-confirm.
document.addEventListener('submit', (event) => {
  const message = event.target.getAttribute('data-confirm');
  if (message && !window.confirm(message)) event.preventDefault();
});
