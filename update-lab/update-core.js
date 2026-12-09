(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.PlicUpdateCore = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";

  const PHASES = Object.freeze(["idle", "checking", "downloading", "paused", "verifying", "installing", "rollback", "rollback_error", "done", "error"]);
  const BUSY_PHASES = new Set(["checking", "downloading", "paused", "verifying", "installing", "rollback", "rollback_error"]);
  const ERROR_COPY = Object.freeze({
    "UPDATE-NETWORK": { title: "Не удалось завершить сетевое соединение", message: "Обновление не установлено. Проверьте доступ к сети через текущий VPN или прокси и повторите попытку позже.", action: "Проверить сеть и повторить" },
    "UPDATE-DISK": { title: "Для загрузки не хватает свободного места", message: "Обновление не установлено. Освободите место или выберите другой доступный диск, затем повторите.", action: "Освободить место и повторить" },
    "UPDATE-PERMISSION": { title: "Нет доступа для записи в выбранное место", message: "Обновление не установлено. Выберите место, куда у вашей учётной записи есть доступ, и повторите.", action: "Выбрать доступное место" },
    "UPDATE-INTEGRITY": { title: "Проверка целостности не пройдена", message: "Пакет не будет установлен. Запустите загрузку заново или передайте код ошибки поддержке.", action: "Загрузить пакет заново" },
    "UPDATE-APP-RUNNING": { title: "Плик ещё работает", message: "Обновление не началось. Сохраните работу, закройте Плик и повторите попытку.", action: "Закрыть Плик и повторить" },
    "UPDATE-UNSUPPORTED-BUILD": { title: "Эта сборка не подходит для текущей системы", message: "Обновление не установлено. Проверьте сведения о системе и выберите совместимую сборку.", action: "Выбрать совместимую сборку" },
    "UPDATE-INSTALL": { title: "Установка не завершилась", message: "Возвращаем предыдущее состояние. Дождитесь окончания отката, затем повторите позже или передайте детали поддержке.", action: "Дождаться отката" },
    "UPDATE-ROLLBACK": { title: "Не удалось подтвердить откат", message: "Состояние установки не подтверждено. Не запускайте новую попытку обновления и обратитесь в поддержку с техническими подробностями.", action: "Скопировать детали для поддержки" },
    "UPDATE-METADATA": { title: "Не удалось проверить параметры обновления", message: "Пакет не установлен. Повторите проверку позже или передайте код ошибки поддержке.", action: "Повторить проверку позже" },
    "UPDATE-SYNCED-DIR": { title: "Папка Плика синхронизируется с OneDrive", message: "Установка в синхронизируемую папку остановлена. Переместите приложение поддерживаемым установщиком в локальную папку вне синхронизации, затем повторите.", action: "Переместить приложение поддерживаемым установщиком" }
  });
  const INITIAL_STATE = Object.freeze({
    phase: "idle", generation: 0, eventSequence: 0, receivedBytes: 0, totalBytes: 0,
    errorCode: null, errorAtPhase: null, details: null, installedVersion: "current (mock)",
    targetVersion: "not checked", outcome: null, scenario: "success",
    packageIdentity: null, resumeCandidate: null
  });

  function isBusy(state) { return BUSY_PHASES.has(state.phase); }
  function stale(state, event) {
    return event.generation !== state.generation || !Number.isInteger(event.eventSequence) || event.eventSequence <= state.eventSequence;
  }
  function withEvent(state, event, patch) { return { ...state, ...patch, eventSequence: event.eventSequence }; }
  function validPackageIdentity(identity) {
    return !!identity && typeof identity.packageId === "string" && identity.packageId.trim().length > 0 &&
      typeof identity.version === "string" && identity.version.trim().length > 0 &&
      typeof identity.sha256 === "string" && /^[a-f\d]{64}$/i.test(identity.sha256);
  }
  function samePackageIdentity(left, right) {
    return validPackageIdentity(left) && validPackageIdentity(right) &&
      left.packageId === right.packageId && left.version === right.version &&
      left.sha256.toLowerCase() === right.sha256.toLowerCase();
  }
  function resolveInstallRoute({ downloadLocation, installLocation } = {}) {
    if (installLocation === "onedrive") {
      return { allowed: false, code: "UPDATE-SYNCED-DIR", stagedFromSyncedDir: false, stagingLocation: null, syncPathRecorded: false };
    }
    return {
      allowed: true,
      code: null,
      stagedFromSyncedDir: downloadLocation === "onedrive",
      stagingLocation: "local private staging (mock)",
      syncPathRecorded: false
    };
  }
  function fail(state, event, code, details) {
    const safeCode = ERROR_COPY[code] ? code : "UPDATE-METADATA";
    const resumeCandidate = safeCode === "UPDATE-NETWORK" && state.phase === "downloading" &&
      state.receivedBytes > 0 && validPackageIdentity(state.packageIdentity)
      ? { packageIdentity: state.packageIdentity, receivedBytes: state.receivedBytes, totalBytes: state.totalBytes }
      : null;
    return withEvent(state, event, { phase: "error", errorCode: safeCode, errorAtPhase: state.phase, details: details || {}, outcome: "not_installed", resumeCandidate });
  }

  function reduce(state, event) {
    if (!state || !event || typeof event.type !== "string") return state || { ...INITIAL_STATE };
    if (event.type === "START") {
      if (isBusy(state) || !PHASES.includes(state.phase)) return state;
      const keepBytes = state.errorCode !== "UPDATE-INTEGRITY";
      const resumeCandidate = keepBytes ? state.resumeCandidate : null;
      return {
        ...INITIAL_STATE, phase: "checking", generation: state.generation + 1, eventSequence: 0,
        resumeCandidate,
        installedVersion: event.installedVersion || INITIAL_STATE.installedVersion,
        targetVersion: event.targetVersion || INITIAL_STATE.targetVersion,
        scenario: event.scenario || state.scenario, outcome: null
      };
    }
    if (stale(state, event)) return state;
    switch (event.type) {
      case "CHECK_FAILED":
        return state.phase === "checking" ? fail(state, event, event.code, event.details) : state;
      case "CHECK_NO_UPDATE":
        return state.phase === "checking" ? withEvent(state, event, { phase: "done", targetVersion: "no update", errorCode: null, details: event.details || {}, outcome: "no_update" }) : state;
      case "CHECK_OK": {
        if (state.phase !== "checking") return state;
        const totalBytes = Number.isSafeInteger(event.totalBytes) && event.totalBytes > 0 ? event.totalBytes : 0;
        if (!totalBytes) return fail(state, event, "UPDATE-METADATA", { reason: "invalid_total_bytes" });
        if (!validPackageIdentity(event.packageIdentity)) return fail(state, event, "UPDATE-METADATA", { reason: "invalid_package_identity" });
        const resumeMatches = samePackageIdentity(state.resumeCandidate && state.resumeCandidate.packageIdentity, event.packageIdentity);
        const receivedBytes = resumeMatches ? Math.min(state.resumeCandidate.receivedBytes, totalBytes) : 0;
        const resumeDetails = state.resumeCandidate && !resumeMatches ? { resumeResetReason: "package_identity_changed" } : {};
        return withEvent(state, event, {
          phase: "downloading", totalBytes, receivedBytes,
          packageIdentity: event.packageIdentity,
          targetVersion: event.packageIdentity.version,
          errorCode: null,
          details: { ...(event.details || {}), ...resumeDetails, resumed: resumeMatches },
          resumeCandidate: null
        });
      }
      case "DOWNLOAD_PROGRESS": {
        if (state.phase !== "downloading" || !Number.isSafeInteger(event.receivedBytes)) return state;
        const receivedBytes = Math.max(state.receivedBytes, Math.min(state.totalBytes, Math.max(0, event.receivedBytes)));
        return withEvent(state, event, { receivedBytes });
      }
      case "PAUSE":
        return state.phase === "downloading" ? withEvent(state, event, { phase: "paused" }) : state;
      case "RESUME":
        return state.phase === "paused" ? withEvent(state, event, { phase: "downloading" }) : state;
      case "DOWNLOAD_FAILED":
        return state.phase === "downloading" ? fail(state, event, event.code, event.details) : state;
      case "VERIFY_START":
        return state.phase === "downloading" && state.receivedBytes === state.totalBytes ? withEvent(state, event, { phase: "verifying", errorCode: null }) : state;
      case "VERIFY_RESULT":
        if (state.phase !== "verifying") return state;
        return event.matches === true ? withEvent(state, event, { phase: "installing", errorCode: null }) : fail(state, event, "UPDATE-INTEGRITY", event.details);
      case "INSTALL_FAILED":
        return state.phase === "installing" ? withEvent(state, event, { phase: "rollback", errorCode: "UPDATE-INSTALL", details: event.details || {}, outcome: "rollback_pending" }) : state;
      case "ROLLBACK_DONE":
        return state.phase === "rollback" ? withEvent(state, event, { phase: "done", installedVersion: state.installedVersion, details: { ...(state.details || {}), rollbackResult: event.details || {} }, outcome: "rolled_back" }) : state;
      case "ROLLBACK_FAILED":
        return state.phase === "rollback" ? withEvent(state, event, { phase: "rollback_error", errorCode: "UPDATE-ROLLBACK", installedVersion: "unknown (mock)", details: { ...(state.details || {}), rollbackResult: event.details || {} }, outcome: "rollback_failed", resumeCandidate: null }) : state;
      case "INSTALL_OK":
        return state.phase === "installing" ? withEvent(state, event, { phase: "done", installedVersion: state.targetVersion, errorCode: null, details: event.details || {}, outcome: "installed" }) : state;
      default:
        return state;
    }
  }
  return Object.freeze({ PHASES, BUSY_PHASES, ERROR_COPY, INITIAL_STATE, isBusy, validPackageIdentity, samePackageIdentity, resolveInstallRoute, reduce });
});
