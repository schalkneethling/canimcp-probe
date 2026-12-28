// Makes a reporter label in the browser. Without JavaScript the button stays
// hidden, and the page's shell command does the same job.
const byId = (id) => document.getElementById(id);

/** 12 random bytes are exactly 16 characters of base64url, which are all allowed in a label. */
function makeLabel() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_");
}

byId("make-label").addEventListener("click", () => {
  const label = makeLabel();
  byId("label").value = label;
  byId("label-header").value = byId("header-line").textContent.replace("<your-label>", label);
  byId("label-endpoint").value = `${byId("endpoint").textContent.trim()}/r/${label}`;
  byId("label-fields").hidden = false;
  byId("label-status").textContent = `Your new reporter label is ${label}`;
});

byId("label-maker").hidden = false;
