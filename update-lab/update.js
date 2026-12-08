const states = new Set(["idle", "checking", "downloading", "verifying", "installing", "rollback", "done", "error"]);
let state = "idle";
function transition(next, detail = "") {
  if (!states.has(next)) throw new Error("unknown state");
  state = next;
  document.querySelector("#message").textContent = next;
  document.querySelector("#details").textContent = detail || "Нет";
}
document.querySelector('[data-event="check"]').addEventListener("click", () => transition("checking"));
document.querySelector('[data-event="retry"]').addEventListener("click", () => transition("checking", "retry"));
window.updateLab = {transition, current: () => state};

