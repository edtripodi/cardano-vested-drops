import '@testing-library/jest-dom/vitest'

// jsdom has no modal <dialog>: model just what the app relies on (not needed in `node` test files).
if (typeof HTMLDialogElement !== 'undefined') {
HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
  this.setAttribute('open', '')
}
HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
  if (!this.hasAttribute('open')) return
  this.removeAttribute('open')
  this.dispatchEvent(new Event('close'))
}
}
