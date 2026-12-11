(() => {
  if (window.parent === window) {
    document.getElementById("gateErr").textContent = "Откройте Потоки ценности в Evolution Platform";
    return;
  }
  window.addEventListener("message", function connect(event) {
    if (event.source !== window.parent || event.data !== "value-streams:connect" || event.ports.length !== 1) return;
    window.removeEventListener("message", connect);
    const port = event.ports[0];
    const pending = new Map();
    let sequence = 0;
    let unsentComment = false;
    function setUnsentComment(value) {
      if (value === unsentComment) return;
      unsentComment = value;
      port.postMessage({unsentComment});
    }
    window.addEventListener("beforeunload", event => {
      if (!unsentComment) return;
      event.preventDefault();
      event.returnValue = "";
    });
    function call(operation, args = {}) {
      return new Promise(resolve => {
        const id = ++sequence;
        const timer = setTimeout(() => {
          pending.delete(id);
          resolve({ error: { message: "Request timed out" } });
        }, 20000);
        pending.set(id, reply => {
          clearTimeout(timer);
          resolve(reply);
        });
        port.postMessage({ id, operation, args });
      });
    }
    function rpc(name, args = {}) {
      switch (name) {
        case "vs_snapshot": return call("snapshot", { p_reality: "asis" });
        case "vs_tb_snapshot": return call("snapshot", { p_reality: "tobe" });
        case "vs_freeze": return call("freeze");
        case "vs_tb_split_step": return call("restructure", { p_target: args.p_id });
        case "vs_tb_merge_steps": return call("restructure", args);
        case "vs_comments_public": return call("comments", { p_reality: "asis" });
        default: {
          const actions = { add_comment:"create", edit_my_comment:"edit", delete_my_comment:"retire" };
          const action = actions[name.replace(/^vs_(?:tb_)?/, "")];
          if (!action) return Promise.resolve({ error:{ code:"22023", message:"Unknown operation" } });
          return call("comment", { p_reality:name.startsWith("vs_tb_") ? "tobe" : "asis",
            p_action:action, p_uid:args.p_uid, p_record:args });
        }
      }
    }
    function mutationAttempt() {
      let intent, key;
      return payload => {
        const next = JSON.stringify(payload);
        if (intent !== next) {
          // getRandomValues is also available to the isolated, opaque-origin iframe.
          const bytes = crypto.getRandomValues(new Uint8Array(16));
          bytes[6] = (bytes[6] & 15) | 64;
          bytes[8] = (bytes[8] & 63) | 128;
          const hex = [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
          key = [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
          intent = next;
        }
        return key;
      };
    }
    const client = { call, rpc, setUnsentComment, mutationAttempt };
    port.onmessage = ({ data: reply }) => {
      if (reply.checkActivity === true) {
        port.postMessage({activityChecked:true,unsentComment});
        return;
      }
      if (reply.context) { window.acceptValueStreams(client, reply.context); return; }
      const deliver = pending.get(reply.id);
      if (deliver) {
        pending.delete(reply.id);
        deliver(reply);
      }
    };
  });
  window.parent.postMessage("value-streams:ready", "*");
})();
