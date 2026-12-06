window.__ModuleLoader__.load({
  id: "@mmcas/dsh-panel",
  factory: (require) => {
    var React = require("react");
    var useState = React.useState;
    var useEffect = React.useEffect;
    var Fragment = React.Fragment;

    // ---------- CSS（--dsw 语义变量，跟随 dsh 明暗主题） ----------
    var css = [
      ".mmcas-btn{display:flex;align-items:center;justify-content:flex-start;gap:8px;width:100%;height:32px;border:none;border-radius:10px;background:transparent;color:var(--dsw-alias-label-secondary,#8a94a6);cursor:pointer;transition:background .15s,color .15s;padding:0 10px;font-size:13px}",
      ".mmcas-btn:hover{background:var(--dsw-alias-interactive-bg-hover,#2a2f3c);color:var(--dsw-alias-label-primary,#e8eaf0)}",
      ".mmcas-btn svg{width:16px;height:16px;flex:none}",
      ".mmcas-wrap{margin-top:6px}",
      ".mmcas-mask{position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:9998}",
      ".mmcas-drawer{position:fixed;top:0;right:0;bottom:0;width:720px;max-width:92vw;z-index:9999;display:flex;flex-direction:column;background:var(--dsw-specific-sidebar-fill,#151821);border-left:1px solid var(--dsw-alias-border-l3,#2a2f3c);box-shadow:-12px 0 40px rgba(0,0,0,.35)}",
      ".mmcas-head{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--dsw-alias-border-l3,#2a2f3c)}",
      ".mmcas-head h3{flex:1;margin:0;font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary,#e8eaf0)}",
      ".mmcas-close{border:none;background:transparent;color:var(--dsw-alias-label-secondary,#8a94a6);cursor:pointer;font-size:18px;line-height:1;padding:4px 8px;border-radius:8px}",
      ".mmcas-close:hover{background:var(--dsw-alias-interactive-bg-hover,#2a2f3c)}",
      ".mmcas-body{flex:1;overflow-y:auto;padding:12px 16px}",
      ".mmcas-sec{font-size:11px;font-weight:600;letter-spacing:.08em;color:var(--dsw-alias-label-tertiary,#6a7282);margin:14px 0 8px}",
      ".mmcas-chips{display:flex;gap:8px;flex-wrap:wrap}",
      ".mmcas-chip{font-size:11.5px;padding:4px 10px;border-radius:20px;border:1px solid var(--dsw-alias-border-l3,#2a2f3c);color:var(--dsw-alias-label-secondary,#8a94a6);display:inline-flex;align-items:center;gap:6px}",
      ".mmcas-dot{width:8px;height:8px;border-radius:50%;display:inline-block}",
      ".mmcas-dot.on{background:#5fd38a}.mmcas-dot.off{background:#ff7d6b}",
      ".mmcas-empty{color:var(--dsw-alias-label-tertiary,#6a7282);font-size:12px;padding:6px 0}",
      ".mmcas-empty.warn{color:#ffb84d}",
      ".mmcas-mem{border-bottom:1px dashed var(--dsw-alias-border-l3,#2a2f3c);padding:7px 0;font-size:12px;color:var(--dsw-alias-label-secondary,#8a94a6);line-height:1.5}",
      ".mmcas-mem .r{color:var(--dsw-alias-label-tertiary,#6a7282);font-size:10.5px}",
      ".mmcas-mem-search{display:flex;gap:6px;margin:8px 0 12px;flex-wrap:wrap;align-items:center}",
      ".mmcas-mem-search .mmcas-input{flex:1;min-width:180px}",
      ".mmcas-mem-search .mmcas-select{width:auto;min-width:86px}",
      ".mmcas-mem-score{color:var(--dsw-alias-label-tertiary,#6a7282);font-size:10.5px;margin-left:6px}",
      ".mmcas-mem-hint{color:var(--dsw-alias-label-tertiary,#6a7282);font-size:11px;padding:4px 0}",
      ".mmcas-mem-hint.warn{color:#ffb84d}",
      ".mmcas-git{display:flex;gap:10px;font-family:Consolas,monospace;font-size:11px;padding:3px 0;border-bottom:1px dashed var(--dsw-alias-border-l3,#2a2f3c);color:var(--dsw-alias-label-secondary,#8a94a6)}",
      ".mmcas-git .h{color:var(--dsw-alias-state-business-primary,#4da3ff);width:62px;flex:none}",
      ".mmcas-sync{font-size:11px;color:var(--dsw-alias-label-tertiary,#6a7282)}",
      ".mmcas-sync.warn{color:#ffb84d}",
      ".mmcas-label{font-size:11px;color:var(--dsw-alias-label-tertiary,#6a7282);min-width:62px;flex:none}",
      ".mmcas-btn-mini{background:transparent;border:1px solid var(--dsw-alias-border,#3a3f4a);border-radius:6px;color:inherit;padding:3px 10px;font-size:12px;cursor:pointer}",
      ".mmcas-input,.mmcas-select,.mmcas-textarea{box-sizing:border-box;width:100%;border:1px solid var(--dsw-alias-border-l3,#2a2f3c);background:var(--dsw-alias-button-elevated-fill,rgba(255,255,255,.03));color:var(--dsw-alias-label-primary,#e8eaf0);border-radius:8px;padding:7px 10px;font-size:13px;outline:none;font-family:inherit}",
      ".mmcas-input:focus,.mmcas-textarea:focus{border-color:var(--dsw-alias-state-business-primary,#4da3ff)}",
      ".mmcas-textarea{min-height:64px;resize:vertical}",
      ".mmcas-row{display:flex;gap:8px;margin-bottom:8px;align-items:center}",
      ".mmcas-btn-primary{border:none;border-radius:8px;background:var(--dsw-alias-state-business-primary,#4da3ff);color:#fff;padding:7px 14px;font-size:12.5px;font-weight:600;cursor:pointer}",
      ".mmcas-btn-primary:hover{filter:brightness(1.1)}",
      ".mmcas-btn-ghost{border:1px solid var(--dsw-alias-border-l3,#2a2f3c);border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#8a94a6);padding:6px 12px;font-size:12px;cursor:pointer}",
      ".mmcas-btn-ghost:hover{color:var(--dsw-alias-label-primary,#e8eaf0)}",
      ".mmcas-btn-danger{border:1px solid #7a3d33;border-radius:8px;background:transparent;color:#ff7d6b;padding:6px 12px;font-size:12px;cursor:pointer}",
      ".mmcas-board{display:grid;grid-template-columns:repeat(3,minmax(160px,1fr));gap:10px}",
      ".mmcas-col{background:var(--dsw-alias-button-elevated-fill,rgba(255,255,255,.03));border:1px solid var(--dsw-alias-border-l3,#2a2f3c);border-radius:12px;overflow:hidden;display:flex;flex-direction:column;max-height:52vh}",
      ".mmcas-col-head{display:flex;align-items:center;gap:6px;padding:9px 10px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary,#e8eaf0);border-bottom:1px solid var(--dsw-alias-border-l3,#2a2f3c)}",
      ".mmcas-col-head .n{margin-left:auto;color:var(--dsw-alias-label-tertiary,#6a7282);font-weight:400}",
      ".mmcas-col-body{overflow-y:auto;padding:8px;display:flex;flex-direction:column;gap:6px}",
      ".mmcas-card{background:var(--dsw-alias-button-elevated-fill,rgba(255,255,255,.02));border:1px solid var(--dsw-alias-border-l3,#2a2f3c);border-radius:10px;padding:9px 10px;cursor:pointer;transition:border-color .15s}",
      ".mmcas-card:hover{border-color:var(--dsw-alias-state-business-primary,#4da3ff)}",
      ".mmcas-card .t{font-size:12.5px;font-weight:500;color:var(--dsw-alias-label-primary,#e8eaf0);line-height:1.4}",
      ".mmcas-card .m{font-size:10.5px;color:var(--dsw-alias-label-tertiary,#6a7282);margin-top:5px;display:flex;gap:6px;align-items:center}",
      ".mmcas-avatar{width:20px;height:20px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;flex:none}",
      ".mmcas-detail{background:var(--dsw-alias-button-elevated-fill,rgba(255,255,255,.03));border:1px solid var(--dsw-alias-border-l3,#2a2f3c);border-radius:12px;padding:12px;margin-top:10px}",
      ".mmcas-detail h4{margin:0 0 6px;font-size:14px;color:var(--dsw-alias-label-primary,#e8eaf0)}",
      ".mmcas-detail .bd{font-size:12.5px;color:var(--dsw-alias-label-secondary,#8a94a6);white-space:pre-wrap;line-height:1.6;margin-bottom:10px}",
      ".mmcas-actions{display:flex;gap:8px;flex-wrap:wrap}",
      ".mmcas-console{background:#0c0e14;border:1px solid var(--dsw-alias-border-l3,#2a2f3c);border-radius:10px;padding:10px;font-family:Consolas,monospace;font-size:11.5px;color:#c8d3e8;white-space:pre-wrap;max-height:260px;overflow-y:auto;min-height:60px}",
      ".mmcas-console .err{color:#ff7d6b}"
    ].join("\n");
    if (typeof document !== "undefined" && !document.querySelector("style[data-plugin-css='mmcas-panel']")) {
      var tag = document.createElement("style");
      tag.dataset.pluginCss = "mmcas-panel";
      tag.textContent = css;
      document.head.appendChild(tag);
    }

    var COLS = [["todo", "待办", "#8a94a6"], ["doing", "进行中", "#4da3ff"], ["done", "完成", "#5fd38a"]];
    var ROLE_C = { modeler: "#4da3ff", coder: "#9c6bff", writer: "#5fd38a" };
    var ROLE_I = { modeler: "M", coder: "C", writer: "W" };
    function capsOf(state) {
      if (state && state.capabilities) return state.capabilities;
      var r = (state && state.role) || "modeler";
      return { mode: "legacy", role: r, captain: r === "modeler", deputy: false, createCard: r === "modeler", backCard: r !== "modeler", changeAnyCard: r === "modeler", changeOwnCard: true, deleteAnyCard: r === "modeler", sendAnyPeer: r === "modeler", remoteControl: r === "modeler", terminal: r === "modeler", manageTokens: r === "modeler", requestGuide: r === "modeler", manageExperts: r === "modeler" };
    }
    // 看板/总控/记忆统一 30 秒一刷；刷新的数据源是宿主 /api/refresh —— 它先与 git 远端对齐
    // （coder、writer 端 push 的卡变更由此进来），再回最新的卡与同步水位
    var REFRESH_MS = 30000;
    // 数据端点：默认同源 /mmcas，由 DSH Web Server 在 web 与 dsh-app:// 桌面端统一提供。
    // 不再从 location.port 推导，也没有桌面端 19398 特例。
    // window.__MMCAS_API__ 仅供测试或独立部署显式覆盖。
    var API = "/mmcas";
    if (typeof window !== "undefined" && window.__MMCAS_API__) {
      API = window.__MMCAS_API__;
    }

    function el(type, props) {
      var children = Array.prototype.slice.call(arguments, 2);
      return React.createElement.apply(null, [type, props].concat(children));
    }
    function avatar(role) {
      var c = ROLE_C[role] || "#8a94a6";
      return el("span", { className: "mmcas-avatar", style: { background: c + "22", color: c } }, ROLE_I[role] || "?");
    }
    function apiCall(method, path, body) {
      return fetch(API + path, {
        method: method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined
      }).then(function (r) { return r.json(); });
    }
    function fmtTime(iso) {
      if (!iso) return "—";
      try { return new Date(iso).toLocaleTimeString(); } catch (e) { return "—"; }
    }
    function syncText(sync) {
      if (!sync) return "同步状态读取中…";
      var t = "上次同步 " + fmtTime(sync.lastRunAt) + " · " + (sync.note || "");
      if (sync.phases) {
        var ph = sync.phases;
        var parts = [];
        if (ph.lsRemoteMs) parts.push("ls " + ph.lsRemoteMs + "ms");
        if (ph.fetchMs) parts.push("fetch " + ph.fetchMs + "ms");
        if (ph.mergeMs) parts.push("merge " + ph.mergeMs + "ms");
        if (ph.pushMs) parts.push("push " + ph.pushMs + "ms");
        if (parts.length) t += " · " + parts.join(" / ");
      }
      if (sync.hint && (sync.hint.sent || sync.hint.received)) t += " · hint " + sync.hint.sent + "/" + sync.hint.received;
      if (sync.heartbeat && sync.heartbeat.phases) {
        var hp = sync.heartbeat.phases;
        var dp = [];
        if (hp.lsRemoteMs) dp.push("ls " + hp.lsRemoteMs + "ms");
        if (hp.commitMs) dp.push("commit " + hp.commitMs + "ms");
        if (hp.fetchMs) dp.push("fetch " + hp.fetchMs + "ms");
        if (hp.mergeMs) dp.push("merge " + hp.mergeMs + "ms");
        if (hp.pushMs) dp.push("push " + hp.pushMs + "ms");
        if (dp.length) t += " · 守护 " + dp.join("/");
      }
      if (sync.heartbeat && sync.heartbeat.lastEvent && sync.heartbeat.mode !== "normal") t += " · " + sync.heartbeat.lastEvent;
      if (sync.conflictSince) t += " · 冲突自 " + fmtTime(sync.conflictSince);
      if (sync.running) t += "（正在与远端对齐）";
      if (sync.behind) t += "（落后 " + sync.behind + "）";
      else if (sync.ahead) t += "（领先 " + sync.ahead + "）";
      if (sync.heartbeat) {   // v1.2 T5.3：守护心跳
        if (sync.heartbeat.alive) t += " · 守护心跳 " + sync.heartbeat.ageSec + "s 前";
        else t += " · ⚠ 守护心跳停滞" + (sync.heartbeat.ageSec === null || sync.heartbeat.ageSec === undefined ? "（未运行）" : "（" + sync.heartbeat.ageSec + "s）");
        var hm = sync.heartbeat.mode;
        if (hm === "conflict") t += " · ⚠ 同步冲突暂停（待人工解决）";
        else if (hm === "blocked") t += " · ⚠ 入库体检拦截（见 sync 日志）";
        else if (hm && hm !== "normal") t += " · ⚠ 同步状态: " + hm;
      }
      return t;
    }

    // ---------- 视图: 总控 ----------
    function Overview() {
      var _s = useState(null), state = _s[0], setState = _s[1];
      var _c = useState(""), cmd = _c[0], setCmd = _c[1];
      var _r = useState(null), roleSel = _r[0], setRoleSel = _r[1];
      var _o = useState(null), out = _o[0], setOut = _o[1];
      var _b = useState(false), busy = _b[0], setBusy = _b[1];
      var _sn = useState(false), syncing = _sn[0], setSyncing = _sn[1];
      var _exm = useState("reviewer"), exMode = _exm[0], setExMode = _exm[1];
      var _exd = useState("model"), exDim = _exd[0], setExDim = _exd[1];
      var _exc = useState(""), exCard = _exc[0], setExCard = _exc[1];
      var _exn = useState(""), exNote = _exn[0], setExNote = _exn[1];
      var _exro = useState(false), exReadOnly = _exro[0], setExReadOnly = _exro[1];
      var _exb = useState(false), exBusy = _exb[0], setExBusy = _exb[1];
      var _exr = useState(""), exMsg = _exr[0], setExMsg = _exr[1];
      var _tf = useState(null), teamForm = _tf[0], setTeamForm = _tf[1];
      var _st = useState(false), showTeam = _st[0], setShowTeam = _st[1];
      var _tm = useState(""), teamMsg = _tm[0], setTeamMsg = _tm[1];
      var _tmsg = useState(""), transportMsg = _tmsg[0], setTransportMsg = _tmsg[1];
      var _mem = useState(null), membersState = _mem[0], setMembersState = _mem[1];
      var _memmsg = useState(""), memberMsg = _memmsg[0], setMemberMsg = _memmsg[1];
      var _inv = useState(null), invitesState = _inv[0], setInvitesState = _inv[1];
      var _invmsg = useState(""), inviteMsg = _invmsg[0], setInviteMsg = _invmsg[1];

      useEffect(function () {
        if (teamForm || !state || !state.team) return;
        var t = state.team;
        setTeamForm({
          repo: t.repo || "",
          tailscale: !!(t.tailscale && t.tailscale.enabled),
          mode: (t.permissions && t.permissions.mode) || "legacy",
          captain: t.captain || "modeler",
          deputy: t.deputy || "",
          host: (t.experts && t.experts.host) || "",
          expertsMode: (t.experts && t.experts.mode) || "observe",
          transportProfile: t.transport && t.transport.profile ? t.transport.profile : (state.teamExists ? "github-only" : ""),
          relayUrl: (t.transport && t.transport.relay && t.transport.relay.url) || ""
        });
      }, [state]);

      function saveTeam() {
        if (!teamForm) return;
        if (!teamForm.transportProfile) { setTeamMsg("请先选择传输方案"); return; }
        var payload = {
          repo: teamForm.repo,
          tailscale: { enabled: !!teamForm.tailscale },
          mode: teamForm.mode,
          captain: teamForm.captain,
          deputy: teamForm.deputy || "",
          experts: { host: teamForm.host || "", mode: teamForm.expertsMode || "observe" },
          transport: { profile: teamForm.transportProfile || "github-only", relay: { url: teamForm.relayUrl || "" } }
        };
        var oldCaptain = state && state.team && state.team.captain;
        if (oldCaptain && oldCaptain !== teamForm.captain) {
          if (!window.confirm("队长将从 " + oldCaptain + " 变更为 " + teamForm.captain + "，确认？")) return;
          payload.confirmCaptain = true;
        }
        apiCall("POST", "/api/team", payload).then(function (r) {
          if (r && r.ok) { setTeamMsg("团队设置已保存"); setShowTeam(false); load(); }
          else setTeamMsg(teamErrorText(r));
        }).catch(function (e) { setTeamMsg(String(e)); });
      }

      function teamErrorText(r) {
        if (r && Array.isArray(r.errors) && r.errors.length) {
          return r.errors.map(function (e) {
            return e.message + (e.fix ? "（" + e.fix + "）" : "");
          }).join("；");
        }
        return (r && r.error) || "保存失败";
      }

      function loadMembers() {
        apiCall("GET", "/api/members").then(function (r) {
          if (r && r.ok) setMembersState(r);
          else setMemberMsg((r && r.error) || "成员信息读取失败");
        }).catch(function (e) { setMemberMsg(String(e)); });
        apiCall("GET", "/api/invites").then(function (r) {
          if (r && r.ok) setInvitesState(r);
        }).catch(function () {});
      }

      useEffect(function () { loadMembers(); }, []);

      function downloadInviteFile(r) {
        try {
          var blob = new Blob([JSON.stringify(r.bundle, null, 2)], { type: "application/json" });
          var a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = "mmcas-invite-" + r.invite.id + ".json";
          document.body.appendChild(a);
          a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        } catch (e) {}
      }

      function generateInvite() {
        var role = window.prompt("邀请角色（modeler|coder|writer）:", "coder");
        if (!role || ["modeler", "coder", "writer"].indexOf(role) < 0) return;
        var ttl = window.prompt("有效期（小时，1-168）:", "24");
        if (ttl === null) return;
        var captain = window.confirm("这是 captain 邀请吗？（仅当前 captain 可发）");
        apiCall("POST", "/api/invites", { role: role, ttlHours: Number(ttl) || 24, captain: captain, confirmCaptain: captain }).then(function (r) {
          if (!r || !r.ok) { setInviteMsg((r && r.error) || "生成邀请失败"); return; }
          setInvitesState(null);
          setInviteMsg("邀请 " + role + " 已生成，有效期至 " + r.invite.expiresAt);
          if (window.confirm("是否下载邀请文件？（可离线发给新成员）")) downloadInviteFile(r);
          window.prompt("邀请码（一次性，复制给新成员）:", r.token);
          loadMembers();
        }).catch(function (e) { setInviteMsg(String(e)); });
      }

      function claimWithInvite() {
        var token = window.prompt("邀请码:", "");
        if (!token || !token.trim()) return;
        var person = window.prompt("显示名（可选）:", "");
        if (person === null) return;
        var confirmCaptain = window.confirm("如果这是 captain 邀请，确认认领 captain？");
        apiCall("POST", "/api/members/claim", { token: token.trim(), person: person.trim(), confirmCaptain: confirmCaptain }).then(function (r) {
          if (r && r.ok) {
            setMembersState(r);
            setMemberMsg("已凭邀请加入：" + r.member.role);
            loadMembers();
          } else {
            setMemberMsg((r && r.error) || "邀请认领失败");
          }
        }).catch(function (e) { setMemberMsg(String(e)); });
      }

      function claimMember() {
        var role = window.prompt("认领角色（modeler|coder|writer）:", "");
        if (!role || ["modeler", "coder", "writer"].indexOf(role) < 0) return;
        var person = window.prompt("显示名（可选）:", "");
        if (person === null) return;
        var captain = window.confirm("是否同时认领 captain？（会转移现有 captain）");
        apiCall("POST", "/api/members/claim", { role: role, person: person.trim(), captain: captain, confirmCaptain: captain }).then(function (r) {
          if (r && r.ok) {
            setMembersState(r);
            setMemberMsg("已认领 " + role + (captain ? " / captain" : ""));
            loadMembers();
          } else {
            setMemberMsg((r && r.error) || "认领失败");
          }
        }).catch(function (e) { setMemberMsg(String(e)); });
      }

      function doctorTransport() {
        apiCall("GET", "/api/transport/doctor").then(function (r) {
          if (!r || r.error) { setTransportMsg((r && r.error) || "体检失败"); return; }
          var bad = (r.checks || []).filter(function (c) { return c.status === "fail"; });
          var warn = (r.checks || []).filter(function (c) { return c.status === "warn"; });
          setTransportMsg((r.ok ? "体检通过" : "体检失败") + " · " + r.profile + " · 推荐 " + r.recommended
            + (bad.length ? " · 失败: " + bad.map(function (c) { return c.id; }).join(",") : "")
            + (warn.length ? " · 提醒: " + warn.map(function (c) { return c.id; }).join(",") : ""));
        }).catch(function (e) { setTransportMsg(String(e)); });
      }

      function backupRelay() {
        apiCall("POST", "/api/relay/backup", {}).then(function (r) {
          if (r && r.ok) setTransportMsg("备份已导出：" + r.file + "（" + r.bytes + " bytes）");
          else setTransportMsg((r && r.error) || "备份失败");
        }).catch(function (e) { setTransportMsg(String(e)); });
      }

      function runExpert(confirm) {
        setExBusy(true);
        setExMsg("");
        apiCall("POST", "/api/experts/run", { mode: exMode, dimension: exDim, cardId: exCard, note: exNote, confirm: !!confirm, readOnly: !!exReadOnly }).then(function (r) {
          setExBusy(false);
          if (r && r.ok) {
            setExMsg("已生成报告：" + (r.reportPath || (r.job && r.job.id) || ""));
            load();
          } else if (r && r.needsConfirm) {
            if (window.confirm("预估 ¥" + r.estimate + "，今日已用 ¥" + r.spent + " / 预算 ¥" + r.budget + "。继续？")) runExpert(true);
            else setExMsg("已取消（预算确认）");
          } else {
            setExMsg((r && r.error) || "运行失败");
          }
        }).catch(function (e) { setExBusy(false); setExMsg(String(e)); });
      }

      function load() {
        fetch(API + "/api/state").then(function (r) { return r.json(); }).then(function (s) { setState(s); }).catch(function () {});
      }
      useEffect(function () {
        load();
        var t = setInterval(load, REFRESH_MS); // 总控同样 30 秒一刷（宿主每 30 秒做一次 git 同步）
        return function () { clearInterval(t); };
      }, []);
      function syncNow() {
        setSyncing(true);
        apiCall("POST", "/api/sync", {}).then(function () { setSyncing(false); load(); }).catch(function () { setSyncing(false); });
      }

      var devs = (state && state.devices) || {};
      var attention = (state && state.attention) || [];
      var git = (state && state.git) || { log: [], branch: "", ahead: 0, behind: 0 };
      var role = roleSel || "coder";

      function runCmd(preset) {
        var c = preset || cmd;
        if (!c.trim()) return;
        setBusy(true);
        setOut("执行中: " + c);
        apiCall("POST", "/api/exec", { role: role, cmd: c, timeoutSec: 30 }).then(function (r) {
          setBusy(false);
          setOut(r.stdout || r.stderr || r.error || "(无输出)");
        }).catch(function (e) { setBusy(false); setOut("请求失败: " + e); });
      }

      var devChips = Object.keys(devs).map(function (k) {
        var d = devs[k];
        return el("span", { className: "mmcas-chip", key: k },
          el("span", { className: "mmcas-dot " + (d.online ? "on" : "off") }),
          (d.name || k) + (d.ip ? " · " + d.ip : ""),
          d.online ? "在线" : "离线"
        );
      });

      var syncTxt = git.ahead > 0 || git.behind > 0
        ? "本地领先 " + git.ahead + " / 落后 " + git.behind + " 个提交（需同步）"
        : "与远端同步";

      // ---- 任务轮询器开关 ----
      var _pl = useState(null), pollerState = _pl[0], setPollerState = _pl[1];
      function loadPoller() {
        fetch(API + "/api/poller").then(function (r) { return r.json(); }).then(setPollerState).catch(function () {});
      }
      useEffect(function () { loadPoller(); var t = setInterval(loadPoller, 15000); return function () { clearInterval(t); }; }, []);
      function setPoller(enabled) {
        apiCall("POST", "/api/poller", { enabled: enabled }).then(function (r) { if (r.ok) setPollerState(r); });
      }
      function setPollerOpt(opt) {
        apiCall("POST", "/api/poller", opt).then(function (r) { if (r.ok) loadPoller(); });
      }
      var _lt = useState(null), lastTick = _lt[0], setLastTick = _lt[1];
      useEffect(function () {
        fetch(API + "/api/poller").then(function (r) { return r.json(); })
          .then(function (s) { if (s && s.history && s.history.length) setLastTick(s.history[s.history.length - 1]); })
          .catch(function () {});
      }, []);

      var pollerMode = (pollerState && pollerState.mode) || (pollerState && pollerState.enabled ? (pollerState.autoClaim ? "auto" : "notify") : "off");
      var outboxState = state && state.outbox;
      var expertState = state && state.experts;
      var exDims = exMode === "reviewer" ? [["model", "模型"], ["code", "代码"]] : [["direction", "方向"], ["model", "模型"], ["code", "代码"]];
      var expertRunUi = expertState && expertState.isHost && expertState.mode !== "off" ? el("div", { className: "mmcas-mem" },
        el("div", { className: "mmcas-sec" }, "运行专家（手动）"),
        el("div", { className: "mmcas-row" },
          el("select", {
            className: "mmcas-select", style: { width: "110px", flex: "none" }, value: exMode,
            onChange: function (e) { setExMode(e.target.value); setExDim(e.target.value === "reviewer" ? "model" : "direction"); }
          },
            el("option", { value: "reviewer" }, "Reviewer"),
            el("option", { value: "guide" }, "Guide")
          ),
          el("select", {
            className: "mmcas-select", style: { width: "100px", flex: "none" }, value: exDim,
            onChange: function (e) { setExDim(e.target.value); }
          },
            exDims.map(function (pair) { return el("option", { value: pair[0], key: pair[0] }, pair[1]); })
          ),
          el("input", { className: "mmcas-input", placeholder: "卡号（可选，如 T-001）", value: exCard, onChange: function (e) { setExCard(e.target.value); } })
        ),
        el("textarea", { className: "mmcas-textarea", placeholder: "补充说明（可选：卡点 / 希望重点判断的方向）", value: exNote, onChange: function (e) { setExNote(e.target.value); } }),
        el("div", { className: "mmcas-row", style: { marginTop: "6px" } },
          el("label", { className: "mmcas-sync" },
            el("input", { type: "checkbox", checked: !!exReadOnly, onChange: function (e) { setExReadOnly(e.target.checked); } }),
            " 只读（不回写沙箱，用 final 文本作报告）"
          )
        ),
        el("div", { className: "mmcas-row", style: { marginTop: "6px" } },
          el("button", { className: "mmcas-btn-primary", disabled: exBusy, onClick: function () { runExpert(false); } }, exBusy ? "运行中…" : "运行专家"),
          el("span", { className: "mmcas-sync" }, "今日 ¥" + (expertState.spentCny || 0) + " · mode=" + expertState.mode)
        ),
        exMsg ? el("div", { className: "mmcas-empty" }, exMsg) : null
      ) : null;
      var pollerUi = el(Fragment, null,
        el("div", { className: "mmcas-sec" }, "任务轮询器（自动接取派发）"),
        el("div", { className: "mmcas-row" },
          el("select", {
            className: "mmcas-select",
            style: { width: "150px", flex: "none" },
            value: pollerMode,
            onChange: function (e) { setPollerOpt({ mode: e.target.value }); }
          },
            el("option", { value: "off" }, "off · 关闭"),
            el("option", { value: "observe" }, "observe · 只记录"),
            el("option", { value: "notify" }, "notify · 只提醒"),
            el("option", { value: "auto" }, "auto · 自动接取")
          ),
          el("button", {
            className: "mmcas-btn-ghost",
            onClick: function () { apiCall("POST", "/api/poller/now", {}).then(function (r) { if (r && r.tick) setLastTick(r.tick); loadPoller(); }); }
          }, "立即轮询一次")
        ),
        el("div", { className: "mmcas-empty" },
          pollerMode !== "off"
            ? "轮询中（每 " + (pollerState.intervalSec || 120) + " 秒）· 模式 " + pollerMode + " · 上次检测 " + (pollerState.lastRun ? new Date(pollerState.lastRun).toLocaleTimeString() : "—")
              + (pollerState.lastFound && pollerState.lastFound.length ? " · 本轮就绪: " + pollerState.lastFound.join(",") : "")
              + (pollerState.lastBlocked && pollerState.lastBlocked.length ? " · 被 WIP 挡住: " + pollerState.lastBlocked.join(",") : "")
              + (pollerState.lastTargetSessionId ? " · 派发到会话 " + String(pollerState.lastTargetSessionId).slice(0, 12) : "")
              + (pollerState.claims && pollerState.claims.length
                  ? " · 最近自动接取: " + pollerState.claims.map(function (c) { return c.id; }).join(",") : "")
            : "已关闭——agent 仅在能工智人发话时接取任务"
        ),
        outboxState && (outboxState.failed || outboxState.waiting)
          ? el("div", { className: "mmcas-empty warn" }, "outbox：失败 " + outboxState.failed + " · 等待 " + outboxState.waiting + "（/api/outbox 可查看/重试）")
          : null,
        expertState && expertState.host
          ? el("div", { className: "mmcas-empty" },
            "专家：host=" + expertState.host + " · mode=" + expertState.mode + " · "
              + (expertState.isHost ? "本机" : "远端")
              + (expertState.lastScanAt ? " · 最近扫描 " + new Date(expertState.lastScanAt).toLocaleTimeString() : "")
              + (expertState.pending ? " · 最近触发 " + expertState.pending : ""))
          : null,
        expertRunUi,
        lastTick ? el("div", { className: "mmcas-empty" },
          "本次 tick：" + (lastTick.wouldClaim && lastTick.wouldClaim.length ? "本会接取 " + lastTick.wouldClaim.join(",") + "；" : "")
            + (lastTick.claimed && lastTick.claimed.length ? "自动接取 " + lastTick.claimed.join(",") + "；" : "")
            + (lastTick.dispatched && lastTick.dispatched.length ? "已派发 " + lastTick.dispatched.join(",") : "无派发")
            + (lastTick.note ? "；" + lastTick.note : "")) : null
      );

      // ---- v1.2：消息区（notices：收发件箱 + ack） ----
      var _nt = useState(null), notices = _nt[0], setNotices = _nt[1];
      var _ntf = useState({ to: "coder", kind: "info", urgency: "normal", scope: "", body: "", preferA2A: true }), nForm = _ntf[0], setNForm = _ntf[1];
      var _ntb = useState(false), ntBusy = _ntb[0], setNtBusy = _ntb[1];
      var _ntm = useState(""), ntMsg = _ntm[0], setNtMsg = _ntm[1];
      var _tr = useState("coder"), tokRole = _tr[0], setTokRole = _tr[1];
      var _tm = useState(""), tokMsg = _tm[0], setTokMsg = _tm[1];
      function loadNotices() {
        fetch(API + "/api/notices").then(function (r) { return r.json(); }).then(function (s) { setNotices((s && s.items) || []); }).catch(function () {});
      }
      useEffect(function () { loadNotices(); var t = setInterval(loadNotices, 10000); return function () { clearInterval(t); }; }, []);
      function sendNotice() {
        if (!nForm.body.trim()) return;
        setNtBusy(true);
        setNtMsg("");
        var endpoint = nForm.preferA2A ? "/api/a2a/send" : "/api/notices";
        apiCall("POST", endpoint, nForm).then(function (r) {
          setNtBusy(false);
          if (r && r.ok) {
            var mode = r.mode || "notice";
            setNtMsg(mode === "notice" && nForm.preferA2A
              ? ("A2A 不可达，已回落 notices: " + (r.id || "") + (r.error ? "（" + r.error + "）" : ""))
              : ("已发送 " + mode + " " + (r.id || "")));
            setNForm({ ...nForm, body: "", scope: "" });
            loadNotices();
          } else {
            setNtMsg((r && r.error) || "发送失败");
          }
        }).catch(function (e) { setNtBusy(false); setNtMsg("请求失败: " + e); });
      }
      function ackNotice(id) { apiCall("POST", "/api/notices/ack", { id: id }).then(function () { loadNotices(); }); }
      var KIND_LABEL = { ruling: "裁决请求", error: "错误上报", stop: "停止指令", info: "一般" };
      var myRoleN = (state && state.role) || "coder";
      var overviewCaps = capsOf(state);
      var noticeTargets = overviewCaps.sendAnyPeer ? ["coder", "writer", "modeler", "all"] : ["modeler"];
      var inboxList = (notices || []).filter(function (n) { return n.to === myRoleN || n.to === "all" || n.from === myRoleN; }).slice(0, 12);
      function rotateToken() {
        if (!window.confirm("轮换 " + tokRole + " 的 A2A token？其他端需同步新的 a2a-tokens.json 后才能互发。")) return;
        apiCall("POST", "/api/a2a/tokens/rotate", { role: tokRole }).then(function (r) {
          setTokMsg(r && r.ok ? ("已轮换 " + r.role + "（本端已重启 A2A；其他端需同步 token 文件）") : ((r && r.error) || "轮换失败"));
        }).catch(function (e) { setTokMsg(String(e)); });
      }
      function revokeToken() {
        if (!window.confirm("吊销 " + tokRole + " 的 A2A token？该端将无法再通过 A2A 发送。")) return;
        apiCall("POST", "/api/a2a/tokens/revoke", { role: tokRole }).then(function (r) {
          setTokMsg(r && r.ok ? ("已吊销 " + r.role + "（本端已重启 A2A）") : ((r && r.error) || "吊销失败"));
        }).catch(function (e) { setTokMsg(String(e)); });
      }
      var a2a = state && state.a2a;
      var a2aRtt = a2a && a2a.peers ? Object.keys(a2a.peers).map(function (k) { return a2a.peers[k] && a2a.peers[k].latencyMs; }).filter(function (v) { return typeof v === "number"; }) : [];
      var a2aAvgRtt = a2aRtt.length ? Math.round(a2aRtt.reduce(function (a, b) { return a + b; }, 0) / a2aRtt.length) : null;
      var a2aLine = el("div", { className: "mmcas-empty" + (a2a && a2a.running ? "" : " warn") },
        a2a
          ? ("A2A：" + (a2a.running
            ? ("运行中 " + a2a.bind + ":" + a2a.port + (a2a.loopbackOnly ? "（仅本机）" : "") + " · peer " + a2a.peersOnline + "/" + a2a.peersTotal + " 在线" + (a2aAvgRtt === null ? "" : " · RTT " + a2aAvgRtt + "ms") + " · 收 " + a2a.received + " / 发 " + a2a.sent + (a2a.fallback ? " / 回落 " + a2a.fallback : ""))
            : ("未启用" + (a2a.error ? "（" + a2a.error + "）" : ""))))
          : "A2A：读取中…");
      var noticesUi = el(Fragment, null,
        el("div", { className: "mmcas-sec" }, "消息（A2A 直连 / notices 回落 / 回执）"),
        el("div", { className: "mmcas-row" },
          a2aLine,
          el("button", { className: "mmcas-btn-ghost", onClick: function () { apiCall("POST", "/api/a2a/refresh", {}).then(function () { loadNotices(); }); } }, "刷新 A2A")),
        overviewCaps.manageTokens ? el("div", { className: "mmcas-row" },
          el("select", { className: "mmcas-select", style: { width: "100px", flex: "none" }, value: tokRole, onChange: function (e) { setTokRole(e.target.value); } },
            el("option", { value: "coder" }, "coder"),
            el("option", { value: "writer" }, "writer"),
            el("option", { value: "modeler" }, "modeler"),
            el("option", { value: "guide" }, "guide"),
            el("option", { value: "reviewer" }, "reviewer")),
          el("button", { className: "mmcas-btn-ghost", onClick: rotateToken }, "轮换 token"),
          el("button", { className: "mmcas-btn-danger", onClick: revokeToken }, "吊销 token")) : null,
        tokMsg ? el("div", { className: "mmcas-empty" }, tokMsg) : null,
        el("div", { className: "mmcas-row" },
          el("select", { className: "mmcas-select", style: { width: "96px", flex: "none" }, value: nForm.to, onChange: function (e) { setNForm({ ...nForm, to: e.target.value }); } },
            noticeTargets.map(function (x) { return el("option", { value: x, key: x }, x); })),
          el("select", { className: "mmcas-select", style: { width: "104px", flex: "none" }, value: nForm.kind, onChange: function (e) { setNForm({ ...nForm, kind: e.target.value }); } },
            Object.keys(KIND_LABEL).map(function (x) { return el("option", { value: x, key: x }, KIND_LABEL[x]); })),
          el("select", { className: "mmcas-select", style: { width: "110px", flex: "none" }, value: nForm.urgency, onChange: function (e) { setNForm({ ...nForm, urgency: e.target.value }); } },
            el("option", { value: "normal" }, "普通"),
            el("option", { value: "urgent" }, "紧急（打断）"))
        ),
        el("div", { className: "mmcas-row" },
          el("input", { className: "mmcas-input", placeholder: "范围（可选：T-115 或 T-115,T-116——停止某方向时用）", value: nForm.scope, onChange: function (e) { setNForm({ ...nForm, scope: e.target.value }); } })
        ),
        el("textarea", { className: "mmcas-textarea", placeholder: "正文", value: nForm.body, onChange: function (e) { setNForm({ ...nForm, body: e.target.value }); } }),
        el("label", { className: "mmcas-empty", style: { display: "flex", gap: "6px", alignItems: "center" } },
          el("input", {
            type: "checkbox",
            checked: nForm.preferA2A,
            onChange: function (e) { setNForm({ ...nForm, preferA2A: e.target.checked }); }
          }),
          "优先 A2A 直连（失败自动回落 notices）"),
        el("div", { className: "mmcas-row", style: { marginTop: "8px" } },
          el("button", { className: "mmcas-btn-primary", disabled: ntBusy, onClick: sendNotice }, ntBusy ? "发送中…" : "发送")),
        ntMsg ? el("div", { className: "mmcas-empty" }, ntMsg) : null,
        inboxList.length ? inboxList.map(function (n) {
          var mine = n.to === myRoleN || n.to === "all";
          return el("div", { className: "mmcas-mem", key: n.id },
            el("span", { style: { fontWeight: 600, color: n.urgency === "urgent" ? "#ff7d6b" : "inherit" } }, "[" + (KIND_LABEL[n.kind] || n.kind) + (n.urgency === "urgent" ? "·紧急" : "") + "] "),
            n.from + " → " + n.to + " · " + n.status + " · " + (n.body || "").slice(0, 110),
            mine && n.status !== "acked" ? el("button", { className: "mmcas-btn-ghost", style: { marginLeft: "8px", padding: "2px 8px" }, onClick: function () { ackNotice(n.id); } }, "回执") : null
          );
        }) : el("div", { className: "mmcas-empty" }, "（暂无消息）")
      );

      // ---- 环境同步（方案 B）----
      var _es = useState(null), envSync = _es[0], setEnvSync = _es[1];
      var _esb = useState(false), esBusy = _esb[0], setEsBusy = _esb[1];
      var _esm = useState(""), esMsg = _esm[0], setEsMsg = _esm[1];

      function loadEnvSync() {
        fetch(API + "/api/env-sync").then(function (r) { return r.json(); }).then(setEnvSync).catch(function () {});
      }
      useEffect(function () { loadEnvSync(); var t = setInterval(loadEnvSync, 8000); return function () { clearInterval(t); }; }, []);

      function esCall(path, body) {
        setEsBusy(true);
        return apiCall("POST", path, body).then(function (r) { setEsBusy(false); if (!r.ok) setEsMsg(r.error || "失败"); return r; }).catch(function (e) { setEsBusy(false); setEsMsg(String(e)); });
      }

      var syncUi = null;
      if (envSync) {
        var myRole = (state && state.role) || role;
        var pending = (envSync.requests || []).filter(function (q) {
          return !(envSync.responses || []).some(function (r) { return r.id === q.id && r.from === myRole; });
        });
        var myRequests = (envSync.requests || []).filter(function (q) { return q.from === myRole; });
        var openTransfer = envSync.transfer && !(envSync.done || []).some(function (d) { return d.endsWith("-" + myRole); });
        var transferDone = envSync.transfer && (envSync.done || []).length >= 2;

        syncUi = el(Fragment, null,
          el("div", { className: "mmcas-sec" }, "环境同步（方案 B：三方同意 + P2P 对齐）"),
          esMsg ? el("div", { className: "mmcas-empty" }, esMsg) : null,
          pending.length ? pending.map(function (q) {
            return el("div", { className: "mmcas-detail", key: q.id },
              el("h4", null, "环境同步请求 " + q.id),
              el("div", { className: "bd" }, q.note),
              el("div", { className: "mmcas-actions" },
                el("button", { className: "mmcas-btn-primary", disabled: esBusy, onClick: function () { esCall("/api/env-sync/respond", { id: q.id, agree: true }); } }, "同意"),
                el("button", { className: "mmcas-btn-danger", disabled: esBusy, onClick: function () { esCall("/api/env-sync/respond", { id: q.id, agree: false }); } }, "拒绝")
              )
            );
          }) : el("div", { className: "mmcas-row" },
            el("button", { className: "mmcas-btn-primary", disabled: esBusy, onClick: function () { esCall("/api/env-sync/request", {}); } }, "一键同步（发起环境对齐）")
          ),
          myRequests.length ? el("div", { className: "mmcas-empty" }, "我的请求 " + myRequests.map(function (q) {
            var ag = (envSync.responses || []).filter(function (r) { return r.id === q.id && r.agree; }).map(function (r) { return r.from; });
            return q.id + "：已同意 " + ag.join("/") + " / 待 " + (3 - 1 - ag.length) + " 端";
          }).join("；")) : null,
          myRequests.length && myRequests.some(function (q) {
            return (envSync.responses || []).filter(function (r) { return r.id === q.id && r.agree; }).length >= 2 && !(envSync.transfer && envSync.transfer.id === q.id);
          }) ? el("div", { className: "mmcas-row" },
            el("button", { className: "mmcas-btn-primary", disabled: esBusy, onClick: function () { var q = myRequests[0]; esCall("/api/env-sync/prepare", { id: q.id }); } }, "准备环境包（打包 + 开放 P2P 下载）")
          ) : null,
          openTransfer && envSync.transfer.from !== myRole ? el("div", { className: "mmcas-detail" },
            el("h4", null, "环境包已就绪（来自 " + envSync.transfer.from + "）"),
            el("div", { className: "mmcas-actions" },
              el("button", { className: "mmcas-btn-primary", disabled: esBusy, onClick: function () { esCall("/api/env-sync/pull", { transfer: envSync.transfer }).then(function (r) { setEsMsg(r.out || r.err || "完成"); }); } }, "开始对齐（P2P 下载并安装差异）")
            )
          ) : null,
          transferDone ? el("div", { className: "mmcas-empty" }, "环境已对齐 ✓") : null
        );
      }

      // 操控门户：legacy 下仅 modeler；equal 下全员（能力位来自 /api/state）
      var remoteState = (state && state.remote) || { pendingIn: [], leases: [] };
      function requestRemote() {
        var reason = window.prompt("申请远程控制 " + (roleSel || "coder") + "（原因）:", "");
        if (reason === null) return;
        apiCall("POST", "/api/remote/request", { target: roleSel || "coder", reason: reason.trim(), minutes: 15 }).then(function (r) {
          if (r && r.ok) { window.alert("已发起远程控制请求 " + r.id + "，等待对方批准"); load(); }
          else window.alert((r && r.error) || "请求失败");
        });
      }
      function approveRemote(id) {
        apiCall("POST", "/api/remote/approve", { id: id, minutes: 15 }).then(function (r) {
          if (r && r.ok) { window.alert("已批准，lease 到期 " + new Date(r.expiresAt).toLocaleTimeString()); load(); }
          else window.alert((r && r.error) || "批准失败");
        });
      }
      function denyRemote(id) {
        apiCall("POST", "/api/remote/deny", { id: id }).then(function (r) {
          if (r && r.ok) load(); else window.alert((r && r.error) || "拒绝失败");
        });
      }
      var isMaster = overviewCaps.remoteControl;
      var controlPortal = isMaster ? el(Fragment, null,
        el("div", { className: "mmcas-sec" }, "远程操控门户"),
        el("div", { className: "mmcas-row" },
          el("select", { className: "mmcas-select", style: { width: "110px", flex: "none" }, value: roleSel || "coder", onChange: function (e) { setRoleSel(e.target.value); } },
            el("option", { value: "modeler" }, "建模手 M"),
            el("option", { value: "coder" }, "编程手 C"),
            el("option", { value: "writer" }, "论文手 W")
          ),
          el("input", {
            className: "mmcas-input", placeholder: "输入远程命令，如 python --version",
            value: cmd, onChange: function (e) { setCmd(e.target.value); },
            onKeyDown: function (e) { if (e.key === "Enter") runCmd(); }
          }),
          el("button", { className: "mmcas-btn-primary", disabled: busy, onClick: function () { runCmd(); } }, busy ? "执行中" : "执行")
        ),
        el("div", { className: "mmcas-row" },
          el("button", { className: "mmcas-btn-ghost", onClick: function () { runCmd("tailscale status"); } }, "设备状态"),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { runCmd("tasklist | findstr /i node"); } }, "进程检查"),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { runCmd("python --version"); } }, "Python 版本"),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { runCmd("cd workspace && git status -sb"); } }, "工作区状态")
        ),
        el("div", { className: "mmcas-console" }, out || "（执行结果将显示在此）"),
        el("div", { className: "mmcas-sec" }, "远程控制授权"),
        el("div", { className: "mmcas-row" },
          el("button", { className: "mmcas-btn-ghost", onClick: requestRemote }, "申请远程授权（" + (roleSel || "coder") + "）")
        ),
        remoteState.pendingIn && remoteState.pendingIn.length
          ? remoteState.pendingIn.map(function (item) {
            return el("div", { className: "mmcas-row", key: item.id },
              el("span", null, item.requester + " 申请：" + (item.reason || "远程控制")),
              el("button", { className: "mmcas-btn-primary", onClick: function () { approveRemote(item.id); } }, "批准"),
              el("button", { className: "mmcas-btn-danger", onClick: function () { denyRemote(item.id); } }, "拒绝")
            );
          })
          : el("div", { className: "mmcas-empty" }, "无待批准的远程控制请求"),
        remoteState.leases && remoteState.leases.length
          ? el("div", { className: "mmcas-empty" }, "已授权：" + remoteState.leases.map(function (lease) {
            return lease.target + " 至 " + new Date(lease.expiresAt).toLocaleTimeString();
          }).join(" · "))
          : null
      ) : null;

      var membersUi = el("div", { className: "mmcas-mem" },
        el("div", { className: "mmcas-row" },
          el("span", { className: "mmcas-sync" }, "成员认领 · 本机 " + ((membersState && membersState.device) || "…")),
          el("button", { className: "mmcas-btn-ghost", onClick: generateInvite }, "生成邀请"),
          el("button", { className: "mmcas-btn-ghost", onClick: claimWithInvite }, "凭邀请码加入"),
          el("button", { className: "mmcas-btn-ghost", onClick: claimMember }, "直接认领")
        ),
        invitesState && invitesState.doctor
          ? el("div", { className: "mmcas-sync" }, "邀请 " + invitesState.doctor.active + " 个有效 · " + invitesState.doctor.expired + " 个过期 · " + invitesState.doctor.used + " 个已用")
          : null,
        inviteMsg ? el("div", { className: "mmcas-sync" }, inviteMsg) : null,
        membersState && membersState.roster && membersState.roster.members.length
          ? el("div", { className: "mmcas-chips" }, membersState.roster.members.map(function (m) {
            return el("span", { className: "mmcas-chip", key: m.device }, m.device + " · " + m.role + (m.captain ? " ★" : ""));
          }))
          : el("div", { className: "mmcas-empty" }, "尚无成员；首人认领后 members.json 随 git 同步。"),
        membersState && membersState.doctor
          ? el("div", { className: "mmcas-sync " + (membersState.doctor.ok ? "" : "warn") },
            "配对体检 " + (membersState.doctor.ok ? "通过" : "有风险")
            + (membersState.doctor.missing && membersState.doctor.missing.length ? " · 缺少 " + membersState.doctor.missing.join(",") : "")
            + (membersState.doctor.captain ? " · captain " + membersState.doctor.captain : ""))
          : null,
        memberMsg ? el("div", { className: "mmcas-sync" }, memberMsg) : null
      );

      var teamUi = el("div", null,
        el("div", { className: "mmcas-sec" }, "团队设置"),
        state && state.teamError ? el("div", { className: "mmcas-mem-hint warn" }, "team.json 非法：" + state.teamError) : null,
        el("div", { className: "mmcas-mem" },
          el("div", { className: "mmcas-row" },
            el("span", { className: "mmcas-sync" }, "模式 " + (((state && state.team) || {}).permissions || {}).mode + " · 队长 " + ((state && state.team) || {}).captain + " · 专家宿主 " + ((((state && state.team) || {}).experts || {}).host || "无") + " · 传输 " + ((state && state.teamExists) ? ((((state && state.team) || {}).transport || {}).profile || "github-only") : ((teamForm && teamForm.transportProfile) || "未选择"))),
            el("button", { className: "mmcas-btn-ghost", onClick: function () { setShowTeam(!showTeam); } }, showTeam ? "收起" : "编辑")
          ),
          showTeam && teamForm ? el("div", null,
            el("div", { className: "mmcas-row" },
              el("span", { className: "mmcas-sync" }, "仓库"),
              el("input", { className: "mmcas-input", value: teamForm.repo, placeholder: "git@github.com:org/repo.git", onChange: function (e) { setTeamForm(Object.assign({}, teamForm, { repo: e.target.value })); } })
            ),
            el("div", { className: "mmcas-row" },
              el("select", { className: "mmcas-select", value: teamForm.mode, onChange: function (e) { setTeamForm(Object.assign({}, teamForm, { mode: e.target.value })); } },
                el("option", { value: "equal" }, "equal 平权"),
                el("option", { value: "legacy" }, "legacy 旧模式")
              ),
              el("select", { className: "mmcas-select", value: teamForm.captain, onChange: function (e) { setTeamForm(Object.assign({}, teamForm, { captain: e.target.value })); } },
                ["modeler", "coder", "writer"].map(function (id) { return el("option", { key: id, value: id }, "队长 " + id); })
              ),
              el("select", { className: "mmcas-select", value: teamForm.deputy, onChange: function (e) { setTeamForm(Object.assign({}, teamForm, { deputy: e.target.value })); } },
                el("option", { value: "" }, "无副队长"),
                ["modeler", "coder", "writer"].map(function (id) { return el("option", { key: id, value: id }, "副队长 " + id); })
              )
            ),
            el("div", { className: "mmcas-row" },
              el("label", { className: "mmcas-sync" },
                el("input", { type: "checkbox", checked: !!teamForm.tailscale, onChange: function (e) { setTeamForm(Object.assign({}, teamForm, { tailscale: e.target.checked })); } }),
                " 使用 Tailscale"
              ),
              el("select", { className: "mmcas-select", value: teamForm.host, onChange: function (e) { setTeamForm(Object.assign({}, teamForm, { host: e.target.value })); } },
                el("option", { value: "" }, "专家不常驻"),
                ["modeler", "coder", "writer"].map(function (id) { return el("option", { key: id, value: id }, "专家宿主 " + id); })
              ),
              el("select", { className: "mmcas-select", value: teamForm.expertsMode, onChange: function (e) { setTeamForm(Object.assign({}, teamForm, { expertsMode: e.target.value })); } },
                el("option", { value: "off" }, "专家关闭"),
                el("option", { value: "observe" }, "专家观察"),
                el("option", { value: "notify" }, "专家通知"),
                el("option", { value: "auto" }, "专家自动")
              )
            ),
            el("div", { className: "mmcas-row" },
              el("select", { className: "mmcas-select", value: teamForm.transportProfile, onChange: function (e) { setTeamForm(Object.assign({}, teamForm, { transportProfile: e.target.value })); } },
                el("option", { value: "" }, "选择传输方案…"),
                el("option", { value: "github-only" }, "传输：仅 GitHub"),
                el("option", { value: "tailscale-hybrid" }, "传输：Tailscale 混合"),
                el("option", { value: "relay-hybrid" }, "传输：Relay 混合"),
                el("option", { value: "relay-only" }, "传输：仅 Relay（实验性）")
              ),
              el("input", { className: "mmcas-input", value: teamForm.relayUrl, placeholder: "relay URL（relay 方案必填）", onChange: function (e) { setTeamForm(Object.assign({}, teamForm, { relayUrl: e.target.value })); } }),
              el("button", { className: "mmcas-btn-ghost", onClick: doctorTransport }, "传输体检"),
              el("button", { className: "mmcas-btn-ghost", onClick: backupRelay }, "导出备份")
            ),
            transportMsg ? el("div", { className: "mmcas-sync" }, transportMsg) : null,
            el("div", { className: "mmcas-row" },
              el("button", { className: "mmcas-btn-primary", onClick: saveTeam }, "保存团队设置"),
              teamMsg ? el("span", { className: "mmcas-sync" }, teamMsg) : null
            )
          ) : el("div", { className: "mmcas-empty" }, "repo " + ((((state && state.team) || {}).repo) || "未设置") + " · 新成员默认继承该团队配置"),
          !showTeam && teamMsg ? el("div", { className: "mmcas-sync" }, teamMsg) : null
        ),
        membersUi
      );

      return el(Fragment, null,
        el("div", { className: "mmcas-sec" }, "待你处理"),
        attention.length ? el("div", { className: "mmcas-mem" }, attention.slice(0, 8).map(function (item) {
          return el("div", { className: "mmcas-row", key: item.id },
            el("span", { style: { fontWeight: 700 } }, item.id),
            el("span", null, item.title || ""),
            el("span", { className: "mmcas-sync" }, item.stageLabel || item.stage || ""),
            el("span", { className: "mmcas-sync" }, item.owner || ""),
            item.question ? el("span", { className: "mmcas-empty" }, item.question) : null
          );
        })) : el("div", { className: "mmcas-empty" }, "暂时没有需要你处理的事。"),
        el("div", { className: "mmcas-sec" }, "成员设备"),
        el("div", { className: "mmcas-chips" }, devChips),
        teamUi,
        pollerUi,
        noticesUi,
        syncUi,
        controlPortal,
        el("div", { className: "mmcas-sec" }, "上下文水位"),
        ((state && state.tokens) || []).length
          ? ((state && state.tokens) || []).map(function (t) {
              var warn = t.total > 700000;
              return el("div", { className: "mmcas-sync " + (warn ? "warn" : ""), key: t.id }, (t.title || String(t.id).slice(0, 12)) + " · ~" + Math.round((t.total || 0) / 1000) + "K token" + (warn ? " ← 接近上限，先落盘交接（卡批注 + memory）再继续或换会话" : ""));
            })
          : el("div", { className: "mmcas-empty" }, "（暂无水位数据）"),
        el("div", { className: "mmcas-sec" }, "同步水位"),
        el("div", { className: "mmcas-row" },
          el("button", { className: "mmcas-btn-ghost", onClick: syncNow, disabled: syncing }, syncing ? "同步中…" : "立即同步"),
          el("span", { className: "mmcas-sync " + (state && state.sync && state.sync.ok === false ? "warn" : "") }, syncText(state && state.sync))
        ),
        el("div", { className: "mmcas-sync " + (git.ahead || git.behind ? "warn" : "") }, git.branch + " · " + syncTxt),
        (git.log || []).map(function (l, i) {
          var p = l.split("|");
          return el("div", { className: "mmcas-git", key: i },
            el("span", { className: "h" }, p[0]),
            el("span", { style: { width: "96px", flex: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, p[1]),
            el("span", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, p.slice(2).join("|"))
          );
        })
      );
    }

    // ---------- 视图: 真看板（三状态 + CRUD） ----------
    function Board() {
      var _s = useState({ cards: [] }), st = _s[0], setSt = _s[1];
      var _d = useState(null), detail = _d[0], setDetail = _d[1];
      var _n = useState(false), creating = _n[0], setCreating = _n[1];
      var _t = useState(""), title = _t[0], setTitle = _t[1];
      var _o = useState("coder"), owner = _o[0], setOwner = _o[1];
      var _p = useState("P1"), priority = _p[0], setPriority = _p[1];
      var _dp = useState(""), depsIn = _dp[0], setDepsIn = _dp[1];
      var _b = useState(""), desc = _b[0], setDesc = _b[1];
      var _e = useState(""), err = _e[0], setErr = _e[1];
      var _f = useState("all"), filter = _f[0], setFilter = _f[1];
      var _r = useState("modeler"), myRole = _r[0], setMyRole = _r[1];
      var _cap = useState(null), capsState = _cap[0], setCapsState = _cap[1];
      var _wl = useState(0), wipLimit = _wl[0], setWipLimit = _wl[1];
      var _ed = useState(false), editing = _ed[0], setEditing = _ed[1];
      var _ef = useState({ title: "", owner: "coder", priority: "P1", deps: "", desc: "" }), form = _ef[0], setForm = _ef[1];
      var _sy = useState(null), sync = _sy[0], setSync = _sy[1];
      var _syb = useState(false), syncing = _syb[0], setSyncing = _syb[1];

      // 刷新 = 宿主先与 git 远端对齐（coder/writer 端的卡变更由此进入本端），再回最新卡
      function load(force, isRetry) {
        if (force) setSyncing(true);
        return apiCall("GET", "/api/refresh" + (force ? "?force=1" : "")).then(function (r) {
          if (!r || !r.cards) throw new Error((r && r.error) || "空响应");
          setSt({ cards: r.cards });
          if (r.sync) setSync(r.sync);
          setErr("");
          // 宿主正在后台与 git 对齐：2 秒后补取一次，让卡面尽快跟上（只补一次，不成环）
          if (r.sync && r.sync.running && !isRetry) setTimeout(function () { load(false, true); }, 2000);
        }).catch(function () {
          // 宿主尚未更新时退回只读端点：至少卡片仍能刷新，只是不带 git 同步
          return apiCall("GET", "/api/tasks").then(function (r2) {
            if (r2 && r2.cards) { setSt(r2); setErr(""); }
          }).catch(function (e) { setErr("刷新失败: " + e); });
        }).then(function () { setSyncing(false); }, function () { setSyncing(false); });
      }
      useEffect(function () {
        load(false);
        fetch(API + "/api/state").then(function (r) { return r.json(); }).then(function (s) { if (s && s.role) setMyRole(s.role); if (s && s.capabilities) setCapsState(s.capabilities); if (s && typeof s.wipLimit === "number") setWipLimit(s.wipLimit); }).catch(function () {});
        var t = setInterval(function () { load(false); }, REFRESH_MS);
        return function () { clearInterval(t); };
      }, []);

      function depsOf(card) {
        return (card.deps || "").replace(/[\[\]']/g, "").split(",").map(function (s) { return s.trim(); }).filter(function (x) { return x; });
      }
      function depsPending(card, all) {
        return depsOf(card).filter(function (d) {
          var dep = all.find(function (c) { return c.id === d; });
          return !dep || dep.status !== "done";
        });
      }

      function act(id, patch) {
        apiCall("PUT", "/api/tasks", { id: id, ...patch }).then(function (r) {
          if (r.ok) { load(); setDetail(null); } else { setErr(r.error || "操作失败"); }
        });
      }
      function del(id) {
        if (!confirm("删除任务卡 " + id + "？")) return;
        apiCall("DELETE", "/api/tasks", { id: id }).then(function (r) {
          if (r.ok) { load(); setDetail(null); } else { setErr(r.error || "删除失败"); }
        });
      }
      function reportCard(id, state, question, answer) {
        var payload = { id: id, state: state };
        if (question) payload.question = question;
        if (answer) payload.note = answer;
        else {
          var note = window.prompt("说明 / 证据（可选）:", "");
          if (note && note.trim()) payload.note = note.trim();
        }
        apiCall("POST", "/api/tasks/report", payload).then(function (r) {
          if (r && r.ok) { load(); setDetail(null); } else { setErr((r && r.error) || "报告失败"); }
        });
      }
      function create() {
        if (!title.trim()) { setErr("标题必填"); return; }
        var depsArr = depsIn.split(/[,，\s]+/).map(function (s) { return s.trim(); }).filter(function (x) { return x; });
        apiCall("POST", "/api/tasks", { title: title.trim(), owner: owner, priority: priority, deps: depsArr, desc: desc.trim() }).then(function (r) {
          if (r.ok) { setCreating(false); setTitle(""); setDesc(""); setDepsIn(""); load(); } else { setErr(r.error || "创建失败"); }
        });
      }

      var cards = (st.cards || []).slice().sort(function (a, b) {
        var pa = (a.priority || "P1").slice(1), pb = (b.priority || "P1").slice(1);
        return pa === pb ? String(a.id).localeCompare(String(b.id)) : pa - pb;
      });
      var visible = filter === "mine" ? cards.filter(function (c) { return c.owner === myRole; })
        : filter === "inbox" ? cards.filter(function (c) { return c.origin && c.status === "todo"; })
        : cards;
      var detailCard = detail ? cards.find(function (c) { return c.id === detail; }) : null;
      var pendingDeps = detailCard ? depsPending(detailCard, cards) : [];
      var caps = capsOf({ capabilities: capsState, role: myRole });
      var canAct = detailCard ? (caps.changeAnyCard || detailCard.owner === myRole) : false;

      var board = COLS.map(function (c) {
        var items = visible.filter(function (x) { return x.status === c[0]; });
        return el("div", { className: "mmcas-col", key: c[0] },
          el("div", { className: "mmcas-col-head" },
            el("span", { className: "mmcas-dot", style: { background: c[2] } }),
            c[1], el("span", { className: "n" }, String(items.length))
          ),
          el("div", { className: "mmcas-col-body" },
            items.map(function (card) {
              var wait = card.status === "todo" ? depsPending(card, cards) : [];
              return el("div", { className: "mmcas-card", key: card.id, onClick: function () { setDetail(card.id); } },
                el("div", { className: "t" }, card.id + " · " + (card.title || "")),
                el("div", { className: "m" },
                  el("span", { style: { fontWeight: 700, color: card.priority === "P0" ? "#ff7d6b" : card.priority === "P1" ? "#ffb84d" : "inherit" } }, card.priority || "P1"),
                  avatar(card.owner),
                  card.updated || card.created || "",
                  card.stageLabel || card.stage ? el("span", { style: { marginLeft: "6px", color: "#9ab" } }, "· " + (card.stageLabel || card.stage)) : null,
                  wait.length ? "⏳ 等待 " + wait.join(",") : ""
                )
              );
            })
          )
        );
      });

      return el(Fragment, null,
        el("div", { className: "mmcas-row" },
          caps.createCard ? el("button", { className: "mmcas-btn-primary", onClick: function () { setCreating(!creating); setDetail(null); } }, creating ? "收起表单" : "新建任务") : null,
          el("button", { className: filter === "all" ? "mmcas-btn-primary" : "mmcas-btn-ghost", onClick: function () { setFilter("all"); } }, "全部"),
          el("button", { className: filter === "mine" ? "mmcas-btn-primary" : "mmcas-btn-ghost", onClick: function () { setFilter("mine"); } }, "我的任务"),
          caps.createCard ? el("button", { className: filter === "inbox" ? "mmcas-btn-primary" : "mmcas-btn-ghost", onClick: function () { setFilter("inbox"); } }, "收件箱") : null,
          caps.backCard ? el("button", { className: "mmcas-btn-ghost", onClick: function () { var t = window.prompt("问题卡标题（简述要裁决或上报的问题）:", ""); if (!t || !t.trim()) return; var d = window.prompt("问题描述（上下文/证据）:", ""); apiCall("POST", "/api/backcard", { title: t.trim(), desc: (d || "").trim() }).then(function (r) { if (r && r.ok) { window.alert("已提交回程卡 " + r.id); load(); } else setErr((r && r.error) || "提交失败"); }); } }, "提交问题卡") : null,
          el("button", { className: "mmcas-btn-ghost", onClick: function () { load(true); }, title: "立即拉取 git 远端（coder/writer 的卡变更）并刷新看板" }, syncing ? "同步中…" : "刷新"),
          el("span", { className: "mmcas-sync", style: { marginLeft: "auto", fontSize: "11px", whiteSpace: "nowrap" } },
            ["modeler", "coder", "writer"].map(function (r) {
              var n = (st.cards || []).filter(function (c) { return c.status === "doing" && c.owner === r; }).length;
              return r.slice(0, 1).toUpperCase() + " " + n + (wipLimit > 0 ? "/" + wipLimit : "");
            }).join("  "))
        ),
        err ? el("div", { className: "mmcas-empty" }, err) : null,
        el("div", { className: "mmcas-sync " + (sync && sync.ok === false ? "warn" : ""), style: { margin: "2px 0 8px" } },
          "看板每 " + Math.round(REFRESH_MS / 1000) + " 秒自动同步 git · " + syncText(sync)),
        creating ? el("div", { className: "mmcas-detail" },
          el("h4", null, "新建任务"),
          el("div", { className: "mmcas-row" },
            el("input", { className: "mmcas-input", placeholder: "任务标题", value: title, onChange: function (e) { setTitle(e.target.value); } }),
            el("select", { className: "mmcas-select", style: { width: "110px", flex: "none" }, value: owner, onChange: function (e) { setOwner(e.target.value); } },
              el("option", { value: "modeler" }, "建模手 M"),
              el("option", { value: "coder" }, "编程手 C"),
              el("option", { value: "writer" }, "论文手 W")
            ),
            el("select", { className: "mmcas-select", style: { width: "90px", flex: "none" }, value: priority, onChange: function (e) { setPriority(e.target.value); } },
              el("option", { value: "P0" }, "P0"),
              el("option", { value: "P1" }, "P1"),
              el("option", { value: "P2" }, "P2")
            )
          ),
          el("input", { className: "mmcas-input", placeholder: "依赖任务 id（逗号分隔，如 T-001,T-002）", value: depsIn, onChange: function (e) { setDepsIn(e.target.value); } }),
          el("textarea", { className: "mmcas-textarea", placeholder: "目标说明与验收标准（可选）", value: desc, onChange: function (e) { setDesc(e.target.value); } }),
          el("div", { className: "mmcas-row", style: { marginTop: "8px" } },
            el("button", { className: "mmcas-btn-primary", onClick: create }, "创建"),
            el("button", { className: "mmcas-btn-ghost", onClick: function () { setCreating(false); } }, "取消")
          )
        ) : null,
        el("div", { className: "mmcas-board" }, board),
        detailCard ? el("div", { className: "mmcas-detail" },
          el("h4", null, detailCard.id + " · " + detailCard.title),
          pendingDeps.length ? el("div", { className: "mmcas-sync warn" }, "⏳ 等待依赖完成: " + pendingDeps.join(", ")) : null,
          editing ? el("div", null,
            el("div", { className: "mmcas-row" },
              el("input", { className: "mmcas-input", placeholder: "标题", value: form.title, onChange: function (e) { setForm({ ...form, title: e.target.value }); } }),
              el("select", { className: "mmcas-select", style: { width: "110px", flex: "none" }, value: form.owner, onChange: function (e) { setForm({ ...form, owner: e.target.value }); } },
                el("option", { value: "modeler" }, "建模手 M"),
                el("option", { value: "coder" }, "编程手 C"),
                el("option", { value: "writer" }, "论文手 W")
              ),
              el("select", { className: "mmcas-select", style: { width: "90px", flex: "none" }, value: form.priority, onChange: function (e) { setForm({ ...form, priority: e.target.value }); } },
                el("option", { value: "P0" }, "P0"),
                el("option", { value: "P1" }, "P1"),
                el("option", { value: "P2" }, "P2")
              )
            ),
            el("input", { className: "mmcas-input", placeholder: "依赖任务 id（逗号分隔，如 T-001,T-002）", value: form.deps, onChange: function (e) { setForm({ ...form, deps: e.target.value }); } }),
            el("textarea", { className: "mmcas-textarea", placeholder: "目标说明与验收标准", value: form.desc, onChange: function (e) { setForm({ ...form, desc: e.target.value }); } }),
            el("div", { className: "mmcas-row", style: { marginTop: "8px" } },
              el("button", { className: "mmcas-btn-primary", onClick: function () { act(detailCard.id, { title: form.title, owner: form.owner, priority: form.priority, deps: form.deps.split(/[,，\s]+/).map(function (s) { return s.trim(); }).filter(function (x) { return x; }), desc: form.desc }); setEditing(false); } }, "保存"),
              el("button", { className: "mmcas-btn-ghost", onClick: function () { setEditing(false); } }, "取消")
            )
          ) : el("div", { className: "bd" }, detailCard.body || "（无正文）"),
          el("div", { className: "mmcas-actions" },
            canAct && detailCard.status === "todo" && pendingDeps.length === 0 ? el("button", { className: "mmcas-btn-primary", onClick: function () { act(detailCard.id, { status: "doing" }); } }, "开始") : null,
            canAct && detailCard.status === "doing" ? el("button", { className: "mmcas-btn-primary", onClick: function () { act(detailCard.id, { status: "done" }); } }, "完成") : null,
            canAct && detailCard.status === "doing" ? el("button", { className: "mmcas-btn-ghost", onClick: function () { reportCard(detailCard.id, "progress"); } }, "报告进展") : null,
            canAct && detailCard.status === "doing" ? el("button", { className: "mmcas-btn-ghost", onClick: function () { var q = window.prompt("问题（一个具体问题）:", ""); if (q && q.trim()) reportCard(detailCard.id, "waiting", q.trim()); } }, "等待回答") : null,
            canAct && detailCard.status === "doing" ? el("button", { className: "mmcas-btn-ghost", onClick: function () { reportCard(detailCard.id, "ready"); } }, "报告完成") : null,
            detailCard.attention ? el("button", { className: "mmcas-btn-primary", onClick: function () { var a = window.prompt("回答 " + detailCard.attention.role + "：" + (detailCard.attention.question || ""), ""); if (a && a.trim()) reportCard(detailCard.id, "answer", null, a.trim()); } }, "回答") : null,
            canAct && detailCard.status !== "done" ? el("button", { className: "mmcas-btn-ghost", onClick: function () {
              var to = window.prompt("转交给（modeler|coder|writer）:", detailCard.owner === "coder" ? "modeler" : "coder");
              if (!to || ["modeler", "coder", "writer"].indexOf(to) < 0) return;
              if (to === detailCard.owner) { setErr("任务卡已属于 " + to); return; }
              var reason = window.prompt("转交说明（可选）:", "");
              if (reason === null) return;
              apiCall("POST", "/api/tasks/handoff", { id: detailCard.id, to: to, reason: reason.trim() }).then(function (r) {
                if (r && r.ok) {
                  window.alert("已转交给 " + to + (r.notice && r.notice.ok ? "，已发送 handoff 通知" : "；通知未发出"));
                  load(); setDetail(null);
                } else setErr((r && r.error) || "转交失败");
              });
            } }, "转交") : null,
            canAct && detailCard.status === "doing" ? el("button", { className: "mmcas-btn-ghost", onClick: function () { act(detailCard.id, { status: "todo" }); } }, "退回待办") : null,
            canAct && detailCard.status === "done" ? el("button", { className: "mmcas-btn-ghost", onClick: function () { var rr = window.prompt("打回原因（必填）:", ""); if (rr && rr.trim()) { apiCall("PUT", "/api/tasks", { id: detailCard.id, status: "todo", reason: rr.trim() }).then(function (r) { if (r && r.ok) { if (r.warning) window.alert(r.warning); load(); setDetail(null); } else setErr((r && r.error) || "打回失败"); }); } } }, "打回（需填原因）") : null,
            caps.createCard && detailCard.origin && detailCard.status === "todo" ? el("button", { className: "mmcas-btn-primary", onClick: function () { var t = window.prompt("正式卡标题（默认沿用原题）:", detailCard.title || ""); if (!t || !t.trim()) return; apiCall("POST", "/api/tasks", { title: t.trim(), owner: "coder", priority: "P1", deps: [], desc: "由回程卡 " + detailCard.id + " 转入。\n\n" + (detailCard.body || "").slice(0, 300) }).then(function (r) { if (r && r.ok) { apiCall("PUT", "/api/tasks", { id: detailCard.id, status: "done" }).then(function () { load(); setDetail(null); }); } else setErr((r && r.error) || "转卡失败"); }); } }, "转正式卡") : null,
            caps.sendAnyPeer && detailCard.status !== "done" ? el("button", { className: "mmcas-btn-danger", onClick: function () { var why = window.prompt("停止该方向（向 " + detailCard.owner + " 端发送紧急 stop，scope=" + detailCard.id + "）。原因/说明（可选）:", ""); if (why === null) return; apiCall("POST", "/api/notices", { to: detailCard.owner, kind: "stop", urgency: "urgent", scope: detailCard.id, body: (why || "").trim() || ("停止 " + detailCard.id + " 方向的后续工作") }).then(function (r) { if (r && r.ok) { window.alert("已发送停止指令 " + r.id); } else setErr((r && r.error) || "发送失败"); }); } }, "停止该方向") : null,
            canAct && !editing ? el("button", { className: "mmcas-btn-ghost", onClick: function () { setForm({ title: detailCard.title || "", owner: detailCard.owner || "coder", priority: detailCard.priority || "P1", deps: depsOf(detailCard).join(","), desc: (detailCard.body || "").split("## 产出物")[0].replace("## 目标", "").trim() }); setEditing(true); } }, "编辑") : null,
            canAct ? el("button", { className: "mmcas-btn-danger", onClick: function () { del(detailCard.id); } }, "删除") : null,
            el("button", { className: "mmcas-btn-ghost", onClick: function () { setDetail(null); setEditing(false); } }, "关闭")
          )
        ) : null
      );
    }

    // ---------- 视图: 审计室（v1.2 W4） ----------
    function AuditRoom() {
      var _d = useState("model"), dim = _d[0], setDim = _d[1];
      var _s = useState(null), st = _s[0], setSt = _s[1];
      var _h = useState(null), bh = _h[0], setBh = _h[1];
      var _cf = useState(null), cfg = _cf[0], setCfg = _cf[1];
      var _sc = useState(false), showCfg = _sc[0], setShowCfg = _sc[1];
      var _ed = useState(null), edit = _ed[0], setEdit = _ed[1];
      var _b = useState(false), busy = _b[0], setBusy = _b[1];
      var _m = useState(""), msg = _m[0], setMsg = _m[1];
      var _nt = useState(""), note = _nt[0], setNote = _nt[1];
      function loadStatus() {
        fetch(API + "/api/audit/status").then(function (r) { return r.json(); }).then(function (s) { setSt(s); }).catch(function () {});
        fetch(API + "/api/bridge/health").then(function (r) { return r.json(); }).then(function (b) { setBh(b); }).catch(function () {});
        fetch(API + "/api/audit/config").then(function (r) { return r.json(); }).then(function (c) { setCfg(c); }).catch(function () {});
      }
      useEffect(function () { loadStatus(); var t = setInterval(loadStatus, 5000); return function () { clearInterval(t); }; }, []);
      // cfg 到货后自动填充编辑表单（首次）
      useEffect(function () {
        if (cfg && cfg.ok && !edit) setEdit({ endpoint: cfg.endpoint, model: cfg.model, protocol: cfg.protocol, maxFeeCny: cfg.maxFeeCny, apiKeyEnv: cfg.apiKeyEnv, apiKey: "" });
      }, [cfg]);
      function saveCfg() {
        var e = edit || {};
        apiCall("PUT", "/api/audit/config", { endpoint: e.endpoint, model: e.model, protocol: e.protocol, maxFeeCny: e.maxFeeCny, apiKey: e.apiKey || undefined, apiKeyEnv: e.apiKeyEnv }).then(function (r) {
          if (r && r.ok) { setMsg("Reviewer 配置已保存（填写了 key 则已写入 credentials）"); setEdit(null); setShowCfg(false); loadStatus(); }
          else setMsg((r && r.error) || "配置保存失败");
        }).catch(function (x) { setMsg(String(x)); });
      }
      function start(confirm) {
        setBusy(true); setMsg("");
        apiCall("POST", "/api/audit", { dimension: dim, confirm: !!confirm, note: note }).then(function (r) {
          setBusy(false);
          if (r && r.ok && r.started) { setMsg("审核已启动：" + r.id + "（约 2–5 分钟，可关闭本抽屉）"); loadStatus(); }
          else if (r && r.needsConfirm) {
            if (window.confirm("预估费用 ≈ ¥" + r.est.estFee + "（" + r.est.files + " 文件 / " + Number(r.est.chars).toLocaleString() + " 字符）——超过阈值。继续？")) start(true);
          } else setMsg((r && r.error) || "启动失败");
        }).catch(function (e) { setBusy(false); setMsg(String(e)); });
      }
      var running = st && st.running;
      var res = st && st.result;
      return el(Fragment, null,
        el("div", { className: "mmcas-row" },
          el("div", { className: "mmcas-sec", style: { flex: 1, marginBottom: 0 } }, "Reviewer（审核者）· 数学模型 / 代码漏洞审核"),
          el("button", { className: "mmcas-btn-mini", onClick: function () { setShowCfg(!showCfg); } }, showCfg ? "收起配置" : "配置 ▾")
        ),
        el("div", { className: "mmcas-empty" }, cfg && cfg.ok
          ? ("通道：" + cfg.model + " @ " + cfg.endpoint + "（" + cfg.protocol + "）· key " + (cfg.hasKey ? "已配置" : "未配置") + " · 阈值 ¥" + cfg.maxFeeCny + " · 源:" + cfg.source)
          : (cfg ? ("配置读取失败：" + (cfg.error || "未知")) : "配置读取中…")),
        showCfg && edit ? el("div", { className: "mmcas-mem" },
          el("div", { className: "mmcas-row" }, el("span", { className: "mmcas-label" }, "Endpoint"), el("input", { className: "mmcas-input", value: edit.endpoint || "", onChange: function (ev) { setEdit(Object.assign({}, edit, { endpoint: ev.target.value })); } })),
          el("div", { className: "mmcas-row" }, el("span", { className: "mmcas-label" }, "模型名"), el("input", { className: "mmcas-input", value: edit.model || "", onChange: function (ev) { setEdit(Object.assign({}, edit, { model: ev.target.value })); } })),
          el("div", { className: "mmcas-row" },
            el("span", { className: "mmcas-label" }, "协议"), el("select", { className: "mmcas-select", style: { width: "130px", flex: "none" }, value: edit.protocol || "responses", onChange: function (ev) { setEdit(Object.assign({}, edit, { protocol: ev.target.value })); } },
              el("option", { value: "responses" }, "responses"), el("option", { value: "chat" }, "chat/completions")),
            el("span", { className: "mmcas-label" }, "阈值¥"), el("input", { className: "mmcas-input", style: { width: "70px", flex: "none" }, value: edit.maxFeeCny || 30, onChange: function (ev) { setEdit(Object.assign({}, edit, { maxFeeCny: ev.target.value })); } })),
          el("div", { className: "mmcas-row" }, el("span", { className: "mmcas-label" }, "API Key"), el("input", { className: "mmcas-input", type: "password", placeholder: "填写后写入 credentials（不回显）", value: edit.apiKey || "", onChange: function (ev) { setEdit(Object.assign({}, edit, { apiKey: ev.target.value })); } })),
          el("div", { className: "mmcas-row" },
            el("button", { className: "mmcas-btn-primary", onClick: saveCfg }, "保存配置"),
            el("button", { className: "mmcas-btn-mini", onClick: function () { setEdit({ endpoint: cfg.endpoint, model: cfg.model, protocol: cfg.protocol, maxFeeCny: cfg.maxFeeCny, apiKeyEnv: cfg.apiKeyEnv, apiKey: "" }); } }, "重置表单")),
          el("div", { className: "mmcas-empty" }, "写入 MMCAS reviewer.json（key 存 dsh .credentials.yaml）。默认通道为本地桥（3220）；换更强专家模型：改 endpoint + model（+key）即可。审核范围仅数学模型 / 代码；旧 settings.yaml 的 reviewer 段会自动只读兼容。")
        ) : null,
        el("div", { className: "mmcas-sec" }, "发起审核（只审数学建模内容）"),
        el("div", { className: "mmcas-row" },
          el("select", { className: "mmcas-select", style: { width: "150px", flex: "none" }, value: dim, onChange: function (e) { setDim(e.target.value); } },
            el("option", { value: "model" }, "数学模型"),
            el("option", { value: "code" }, "代码成品")),
          el("button", { className: "mmcas-btn-primary", disabled: busy || running, onClick: function () { start(false); } }, running ? "审核中…" : "开始审核")
        ),
        el("div", { className: "mmcas-row" },
          el("textarea", { className: "mmcas-input", style: { minHeight: "44px" }, placeholder: "补充说明（可选：本轮审核重点 / 跨文件提醒）", value: note, onChange: function (ev) { setNote(ev.target.value); } })
        ),
        msg ? el("div", { className: "mmcas-empty" }, msg) : null,
        running ? el("div", { className: "mmcas-sync" }, "运行中：" + st.dimension + " · 启动于 " + st.startedAt) : null,
        res ? el("div", { className: "mmcas-mem" },
          res.ok
            ? ("✓ " + res.dimension + " 审核完成 · " + res.elapsedS + "s · ≈¥" + res.estFee + (res.usage ? (" · in=" + (res.usage.input_tokens || "?") + " out=" + (res.usage.output_tokens || "?")) : ""))
            : ("✗ " + (res.error || "失败")),
          res.ok && res.reportPath ? el("div", { className: "r" }, String(res.reportPath)) : null,
          res.ok && res.notice ? el("div", { className: "r" }, "通知已发送: " + res.notice) : null
        ) : null,
        bh ? el("div", { className: "mmcas-empty" + ((bh.ok && bh.bridge && !bh.bridge.lastUpstreamError) ? "" : " warn") },
          bh.ok
            ? ("桥：在线 · " + ((bh.bridge.models || []).join("/")) +
              (bh.bridge.lastUpstreamError
                ? (" · ⚠ 最近上游错误 " + (bh.bridge.lastUpstreamError.status || "?") + "（" + String(bh.bridge.lastUpstreamError.at || "").slice(0, 19) + "）")
                : (bh.bridge.lastSuccessAt ? (" · 最近成功 " + String(bh.bridge.lastSuccessAt).slice(0, 19)) : " · 尚无调用记录")))
            : ("桥：✗ " + (bh.error || "不可达") + "（默认通道将失败；检查 3220 或改配置走外部端点）")) : null,
        st && st.history && st.history.length ? el("div", { className: "mmcas-sec" }, "最近审核") : null,
        st && st.history && st.history.length ? st.history.slice(0, 5).map(function (h) {
          return el("div", { className: "mmcas-empty", key: h.id },
            "[" + h.status + "] " + h.dimension + " · " + String(h.startedAt || "").slice(0, 19) +
            (h.reportPath ? " · " + String(h.reportPath).split(/[\\/]/).pop() : "") +
            (h.error ? " · " + h.error : ""));
        }) : null,
        el("div", { className: "mmcas-empty" }, "报告落盘于工作区 audit/ 目录。审核仅覆盖模型与代码漏洞，不评写作/排版。")
      );
    }

    // ---------- 视图: 指导者 ----------
    function GuideRoom() {
      var _d = useState("direction"), dim = _d[0], setDim = _d[1];
      var _s = useState(null), st = _s[0], setSt = _s[1];
      var _h = useState(null), bh = _h[0], setBh = _h[1];
      var _cf = useState(null), cfg = _cf[0], setCfg = _cf[1];
      var _sc = useState(false), showCfg = _sc[0], setShowCfg = _sc[1];
      var _ed = useState(null), edit = _ed[0], setEdit = _ed[1];
      var _b = useState(false), busy = _b[0], setBusy = _b[1];
      var _m = useState(""), msg = _m[0], setMsg = _m[1];
      var _nt = useState(""), note = _nt[0], setNote = _nt[1];
      function loadStatus() {
        fetch(API + "/api/guide/status").then(function (r) { return r.json(); }).then(function (s) { setSt(s); }).catch(function () {});
        fetch(API + "/api/bridge/health").then(function (r) { return r.json(); }).then(function (b) { setBh(b); }).catch(function () {});
        fetch(API + "/api/guide/config").then(function (r) { return r.json(); }).then(function (c) { setCfg(c); }).catch(function () {});
      }
      useEffect(function () { loadStatus(); var t = setInterval(loadStatus, 5000); return function () { clearInterval(t); }; }, []);
      useEffect(function () {
        if (cfg && cfg.ok && !edit) setEdit({ endpoint: cfg.endpoint, model: cfg.model, protocol: cfg.protocol, maxFeeCny: cfg.maxFeeCny, apiKeyEnv: cfg.apiKeyEnv, apiKey: "" });
      }, [cfg]);
      function saveCfg() {
        var e = edit || {};
        apiCall("PUT", "/api/guide/config", { endpoint: e.endpoint, model: e.model, protocol: e.protocol, maxFeeCny: e.maxFeeCny, apiKey: e.apiKey || undefined, apiKeyEnv: e.apiKeyEnv }).then(function (r) {
          if (r && r.ok) { setMsg("Guide 配置已保存（填写了 key 则已写入 credentials）"); setEdit(null); setShowCfg(false); loadStatus(); }
          else setMsg((r && r.error) || "配置保存失败");
        }).catch(function (x) { setMsg(String(x)); });
      }
      function start(confirm) {
        setBusy(true); setMsg("");
        apiCall("POST", "/api/guide", { dimension: dim, confirm: !!confirm, note: note }).then(function (r) {
          setBusy(false);
          if (r && r.ok && r.started) { setMsg("指导已启动：" + r.id + "（约 2–5 分钟，可关闭本抽屉）"); loadStatus(); }
          else if (r && r.needsConfirm) {
            if (window.confirm("预估费用 ≈ ¥" + r.est.estFee + "（" + r.est.files + " 文件 / " + Number(r.est.chars).toLocaleString() + " 字符）——超过阈值。继续？")) start(true);
          } else setMsg((r && r.error) || "启动失败");
        }).catch(function (e) { setBusy(false); setMsg(String(e)); });
      }
      var running = st && st.running;
      var res = st && st.result;
      function proposeCard() {
        if (!res || !res.ok) return;
        if (!window.confirm("根据指导报告创建候选任务卡？会以 todo 状态创建，需 captain 复核后再执行。")) return;
        var title = window.prompt("候选卡标题", "Guide建议：" + res.dimension + "（" + new Date().toLocaleDateString() + "）");
        if (!title) return;
        var owner = window.prompt("Owner（modeler|coder|writer）", "coder");
        if (!owner || ["modeler", "coder", "writer"].indexOf(owner) < 0) { setMsg("Owner 非法"); return; }
        var priority = window.prompt("优先级（P0|P1|P2）", "P1");
        if (!priority || ["P0", "P1", "P2"].indexOf(priority) < 0) { setMsg("优先级非法"); return; }
        var desc = "来源：Guide 指导报告 " + (res.reportPath || "") + "\n建议：请 captain 复核后拆分/执行。";
        apiCall("POST", "/api/tasks", { title: title, owner: owner, priority: priority, desc: desc }).then(function (r) {
          if (r && r.ok) setMsg("已创建候选卡 " + r.id + "（todo，待 captain 复核）");
          else setMsg((r && r.error) || "创建失败");
        }).catch(function (e) { setMsg(String(e)); });
      }
      return el(Fragment, null,
        el("div", { className: "mmcas-row" },
          el("div", { className: "mmcas-sec", style: { flex: 1, marginBottom: 0 } }, "Guide（指导者）· 方向 / 模型 / 实现路线"),
          el("button", { className: "mmcas-btn-mini", onClick: function () { setShowCfg(!showCfg); } }, showCfg ? "收起配置" : "配置 ▾")
        ),
        el("div", { className: "mmcas-empty" }, cfg && cfg.ok
          ? ("通道：" + cfg.model + " @ " + cfg.endpoint + "（" + cfg.protocol + "）· key " + (cfg.hasKey ? "已配置" : "未配置") + " · 阈值 ¥" + cfg.maxFeeCny + " · 源:" + cfg.source)
          : (cfg ? ("配置读取失败：" + (cfg.error || "未知")) : "配置读取中…")),
        showCfg && edit ? el("div", { className: "mmcas-mem" },
          el("div", { className: "mmcas-row" }, el("span", { className: "mmcas-label" }, "Endpoint"), el("input", { className: "mmcas-input", value: edit.endpoint || "", onChange: function (ev) { setEdit(Object.assign({}, edit, { endpoint: ev.target.value })); } })),
          el("div", { className: "mmcas-row" }, el("span", { className: "mmcas-label" }, "模型名"), el("input", { className: "mmcas-input", value: edit.model || "", onChange: function (ev) { setEdit(Object.assign({}, edit, { model: ev.target.value })); } })),
          el("div", { className: "mmcas-row" },
            el("span", { className: "mmcas-label" }, "协议"), el("select", { className: "mmcas-select", style: { width: "130px", flex: "none" }, value: edit.protocol || "responses", onChange: function (ev) { setEdit(Object.assign({}, edit, { protocol: ev.target.value })); } },
              el("option", { value: "responses" }, "responses"), el("option", { value: "chat" }, "chat/completions")),
            el("span", { className: "mmcas-label" }, "阈值¥"), el("input", { className: "mmcas-input", style: { width: "70px", flex: "none" }, value: edit.maxFeeCny || 50, onChange: function (ev) { setEdit(Object.assign({}, edit, { maxFeeCny: ev.target.value })); } })),
          el("div", { className: "mmcas-row" }, el("span", { className: "mmcas-label" }, "API Key"), el("input", { className: "mmcas-input", type: "password", placeholder: "填写后写入 credentials（不回显）", value: edit.apiKey || "", onChange: function (ev) { setEdit(Object.assign({}, edit, { apiKey: ev.target.value })); } })),
          el("div", { className: "mmcas-row" },
            el("button", { className: "mmcas-btn-primary", onClick: saveCfg }, "保存配置"),
            el("button", { className: "mmcas-btn-mini", onClick: function () { setEdit({ endpoint: cfg.endpoint, model: cfg.model, protocol: cfg.protocol, maxFeeCny: cfg.maxFeeCny, apiKeyEnv: cfg.apiKeyEnv, apiKey: "" }); } }, "重置表单")),
          el("div", { className: "mmcas-empty" }, "写入 MMCAS guide.json（key 存 dsh .credentials.yaml）。建议使用比执行手更强的专家模型；默认本地桥 3220。Guide 只出方向/路线，不写代码/论文。")
        ) : null,
        el("div", { className: "mmcas-sec" }, "发起指导"),
        el("div", { className: "mmcas-row" },
          el("select", { className: "mmcas-select", style: { width: "170px", flex: "none" }, value: dim, onChange: function (e) { setDim(e.target.value); } },
            el("option", { value: "direction" }, "方向 / 关键路径"),
            el("option", { value: "model" }, "更强数学模型"),
            el("option", { value: "code" }, "算法 / 实现路线")),
          el("button", { className: "mmcas-btn-primary", disabled: busy || running, onClick: function () { start(false); } }, running ? "指导中…" : "开始指导")
        ),
        el("div", { className: "mmcas-row" },
          el("textarea", { className: "mmcas-input", style: { minHeight: "44px" }, placeholder: "补充说明（可选：当前卡点 / 希望重点判断的方向 / 剩余时间）", value: note, onChange: function (ev) { setNote(ev.target.value); } })
        ),
        msg ? el("div", { className: "mmcas-empty" }, msg) : null,
        running ? el("div", { className: "mmcas-sync" }, "运行中：" + st.dimension + " · 启动于 " + st.startedAt) : null,
        res ? el("div", { className: "mmcas-mem" },
          res.ok
            ? ("✓ " + res.dimension + " 指导完成 · " + res.elapsedS + "s · ≈¥" + res.estFee + (res.usage ? (" · in=" + (res.usage.input_tokens || "?") + " out=" + (res.usage.output_tokens || "?")) : ""))
            : ("✗ " + (res.error || "失败")),
          res.ok && res.reportPath ? el("div", { className: "r" }, String(res.reportPath)) : null,
          res.ok && res.notice ? el("div", { className: "r" }, "通知已发送: " + res.notice) : null,
          res.ok ? el("button", { className: "mmcas-btn-ghost", style: { marginTop: "6px" }, onClick: proposeCard }, "转候选任务卡") : null
        ) : null,
        bh ? el("div", { className: "mmcas-empty" + ((bh.ok && bh.bridge && !bh.bridge.lastUpstreamError) ? "" : " warn") },
          bh.ok
            ? ("桥：在线 · " + ((bh.bridge.models || []).join("/")) +
              (bh.bridge.lastUpstreamError
                ? (" · ⚠ 最近上游错误 " + (bh.bridge.lastUpstreamError.status || "?") + "（" + String(bh.bridge.lastUpstreamError.at || "").slice(0, 19) + "）")
                : (bh.bridge.lastSuccessAt ? (" · 最近成功 " + String(bh.bridge.lastSuccessAt).slice(0, 19)) : " · 尚无调用记录")))
            : ("桥：✗ " + (bh.error || "不可达") + "（默认通道将失败；检查 3220 或改配置走外部端点）")) : null,
        st && st.history && st.history.length ? el("div", { className: "mmcas-sec" }, "最近指导") : null,
        st && st.history && st.history.length ? st.history.slice(0, 5).map(function (h) {
          return el("div", { className: "mmcas-empty", key: h.id },
            "[" + h.status + "] " + h.dimension + " · " + String(h.startedAt || "").slice(0, 19) +
            (h.reportPath ? " · " + String(h.reportPath).split(/[\\/]/).pop() : "") +
            (h.error ? " · " + h.error : ""));
        }) : null,
        el("div", { className: "mmcas-empty" }, "报告落盘于工作区 guidance/ 目录。Guide 只给方向与路线；执行仍由三名执行手完成。")
      );
    }

    // ---------- 视图: 半交互终端 ----------
    function TerminalRoom() {
      var _o = useState(""), out = _o[0], setOut = _o[1];
      var _s = useState(0), seq = _s[0], setSeq = _s[1];
      var _r = useState(false), running = _r[0], setRunning = _r[1];
      var _sh = useState(""), shell = _sh[0], setShell = _sh[1];
      var _k = useState("pipe"), kind = _k[0], setKind = _k[1];
      var _cw = useState(""), cwd = _cw[0], setCwd = _cw[1];
      var _c = useState(""), cmd = _c[0], setCmd = _c[1];
      var _e = useState(""), err = _e[0], setErr = _e[1];
      function append(text) {
        if (!text) return;
        setOut(function (prev) {
          var next = prev + text;
          return next.length > 200000 ? next.slice(-200000) : next;
        });
      }
      function poll() {
        fetch(API + "/api/terminal/poll?since=" + seq).then(function (r) { return r.json(); }).then(function (s) {
          if (!s || !s.ok) { setErr((s && s.error) || "终端状态读取失败"); return; }
          if (s.chunks && s.chunks.length) {
            append(s.chunks.map(function (c) { return c.text; }).join(""));
            setSeq(s.seq);
          }
          setRunning(!!s.running);
          setShell(s.shell || "");
          setCwd(s.cwd || "");
          setKind(s.kind || "pipe");
          if (s.error) setErr(s.error);
        }).catch(function (e) { setErr(String(e)); });
      }
      useEffect(function () { var t = setInterval(poll, 500); return function () { clearInterval(t); }; }, [seq]);
      useEffect(function () { openTerm(); }, []);
      function openTerm() {
        setErr("");
        apiCall("POST", "/api/terminal/open", {}).then(function (s) {
          if (s && s.ok) {
            setOut("");
            setSeq(0);
            setRunning(!!s.running);
            setShell(s.shell || "");
            setCwd(s.cwd || "");
            setKind(s.kind || "pipe");
            if (s.chunks && s.chunks.length) { append(s.chunks.map(function (c) { return c.text; }).join("")); setSeq(s.seq); }
          } else setErr((s && s.error) || "打开失败");
        }).catch(function (e) { setErr(String(e)); });
      }
      function send() {
        var text = cmd;
        if (!text.trim()) return;
        apiCall("POST", "/api/terminal/input", { data: text + "\n" }).then(function (r) {
          if (r && r.ok) { append("\n> " + text + "\n"); setCmd(""); }
          else setErr((r && r.error) || "输入失败");
        }).catch(function (e) { setErr(String(e)); });
      }
      function closeTerm() {
        apiCall("POST", "/api/terminal/close", {}).then(function () { setRunning(false); });
      }
      return el(Fragment, null,
        el("div", { className: "mmcas-sec" }, "终端 · WebTTY"),
        el("div", { className: "mmcas-empty" + (err ? " warn" : "") },
          (running ? "运行中" : "未运行") + " · " + (kind === "pty" ? "PTY" : "pipes") + " · " + (shell || "shell") + " · cwd " + (cwd || "—") +
          " · 命令审计写入本地 terminal-audit.log；PTY 支持 TAB/Ctrl+C"),
        err ? el("div", { className: "mmcas-empty warn" }, "终端错误：" + err) : null,
        el("pre", { className: "mmcas-console", style: { height: "48vh", maxHeight: "48vh", whiteSpace: "pre-wrap" } }, out || "（打开终端后输出显示在此）"),
        el("div", { className: "mmcas-row", style: { marginTop: "8px" } },
          el("input", {
            className: "mmcas-input", placeholder: "输入命令，回车发送（不要输入密钥）", value: cmd,
            onChange: function (e) { setCmd(e.target.value); },
            onKeyDown: function (e) { if (e.key === "Enter") send(); }
          }),
          el("button", { className: "mmcas-btn-primary", disabled: !running, onClick: send }, "发送"),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { setOut(""); } }, "清屏"),
          el("button", { className: "mmcas-btn-ghost", onClick: openTerm }, running ? "重开" : "打开"),
          el("button", { className: "mmcas-btn-danger", disabled: !running, onClick: closeTerm }, "关闭")
        ),
        el("div", { className: "mmcas-empty" }, "安全边界：legacy 下仅 modeler，equal 模式全员可用；命令与时间写入本机审计日志；不开放入站终端。")
      );
    }

    // ---------- 视图: 共享记忆 ----------
    function Memory() {
      var _s = useState(null), state = _s[0], setState = _s[1];
      var _q = useState(""), query = _q[0], setQuery = _q[1];
      var _m = useState("hybrid"), mode = _m[0], setMode = _m[1];
      var _r = useState("all"), role = _r[0], setRole = _r[1];
      var _res = useState(null), result = _res[0], setResult = _res[1];
      var _b = useState(false), busy = _b[0], setBusy = _b[1];
      var _e = useState(""), err = _e[0], setErr = _e[1];
      useEffect(function () {
        var alive = true;
        function load() { fetch(API + "/api/state").then(function (r) { return r.json(); }).then(function (s) { if (alive) setState(s); }).catch(function () {}); }
        load();
        var t = setInterval(load, REFRESH_MS);
        return function () { alive = false; clearInterval(t); };
      }, []);
      function doSearch() {
        var q = query.trim();
        setErr("");
        if (!q) { setResult(null); return; }
        setBusy(true);
        var url = API + "/api/memory/search?q=" + encodeURIComponent(q)
          + "&mode=" + encodeURIComponent(mode)
          + "&role=" + encodeURIComponent(role)
          + "&limit=20";
        fetch(url)
          .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
          .then(function (x) {
            if (!x.ok || !x.j || !x.j.ok) throw new Error((x.j && x.j.error) || ("HTTP " + (x.ok ? 200 : 500)));
            setResult(x.j);
          })
          .catch(function (e) { setResult(null); setErr(String((e && e.message) || e)); })
          .then(function () { setBusy(false); });
      }
      var mems = result ? (result.results || []) : ((state && state.memory) || []);
      var hint = null;
      if (err) hint = el("div", { className: "mmcas-mem-hint warn" }, "搜索失败：" + err);
      else if (result && result.fallback) hint = el("div", { className: "mmcas-mem-hint warn" }, "语义索引不可用，已回退：" + result.fallback);
      else if (result && result.backendNote) hint = el("div", { className: "mmcas-mem-hint warn" }, result.backendNote);
      else if (result) hint = el("div", { className: "mmcas-mem-hint" }, "命中 " + result.total + " 条 · " + (result.effectiveMode || result.mode) + " · " + (result.provider || "hash") + (result.backend ? " / " + result.backend : ""));
      else hint = el("div", { className: "mmcas-mem-hint" }, "最近写入的记忆；输入关键词可做混合/语义检索。");
      var list = mems.length
        ? mems.map(function (m, i) {
          var rc = ROLE_C[m.role] || "#8a94a6";
          var body = String(m.body !== undefined ? m.body : (m.text || "")).slice(0, 400);
          var score = typeof m.score === "number" ? el("span", { className: "mmcas-mem-score" }, "分=" + m.score.toFixed(3)) : null;
          return el("div", { className: "mmcas-mem", key: (m.file || "") + ":" + (m.date || "") + ":" + (m.time || "") + ":" + i },
            el("span", { style: { color: rc, fontWeight: 600 } }, "[" + (ROLE_I[m.role] || "?") + "] "),
            body,
            score,
            el("div", { className: "r" }, m.date + " " + m.time + (m.file ? " · " + m.file : ""))
          );
        })
        : el("div", { className: "mmcas-empty" }, query ? "无命中" : "暂无记忆条目（用 memory-log 写入，git 同步共享）");
      return el(Fragment, null,
        el("div", { className: "mmcas-mem-search" },
          el("input", {
            className: "mmcas-input",
            placeholder: "搜索共享记忆（支持语义/混合）",
            value: query,
            onChange: function (e) { setQuery(e.target.value); },
            onKeyDown: function (e) { if (e.key === "Enter") doSearch(); }
          }),
          el("select", { className: "mmcas-select", value: mode, onChange: function (e) { setMode(e.target.value); } },
            el("option", { value: "hybrid" }, "混合"),
            el("option", { value: "semantic" }, "语义"),
            el("option", { value: "vector" }, "向量"),
            el("option", { value: "word" }, "词匹配")
          ),
          el("select", { className: "mmcas-select", value: role, onChange: function (e) { setRole(e.target.value); } },
            el("option", { value: "all" }, "全部"),
            el("option", { value: "modeler" }, "建模"),
            el("option", { value: "coder" }, "编程"),
            el("option", { value: "writer" }, "论文")
          ),
          el("button", { className: "mmcas-btn-primary", disabled: busy, onClick: doSearch }, busy ? "搜索中…" : "搜索"),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { setQuery(""); setResult(null); setErr(""); } }, "清空")
        ),
        hint,
        list
      );
    }

    function SettingsRoom(props) {
      var _r = useState(null), roles = _r[0], setRoles = _r[1];
      var _sel = useState(""), roleSel = _sel[0], setRoleSel = _sel[1];
      var _m = useState(""), msg = _m[0], setMsg = _m[1];
      var _rel = useState(null), relay = _rel[0], setRelay = _rel[1];
      var _st = useState(null), smState = _st[0], setSmState = _st[1];
      var _a2a = useState(null), a2a = _a2a[0], setA2a = _a2a[1];
      var _tok = useState(null), a2aTokens = _tok[0], setA2aTokens = _tok[1];
      var _tokRole = useState("coder"), tokenRole = _tokRole[0], setTokenRole = _tokRole[1];
      var _tokMsg = useState(""), tokenMsg = _tokMsg[0], setTokenMsg = _tokMsg[1];
      var _mem = useState(null), members = _mem[0], setMembers = _mem[1];
      var _tc = useState(null), teamCfg = _tc[0], setTeamCfg = _tc[1];
      var _pv = useState(null), providers = _pv[0], setProviders = _pv[1];
      var _ps = useState(""), providerSel = _ps[0], setProviderSel = _ps[1];
      var _ms = useState(""), modelSel = _ms[0], setModelSel = _ms[1];
      var _mc = useState(null), memCfg = _mc[0], setMemCfg = _mc[1];
      var _mst = useState(null), memStats = _mst[0], setMemStats = _mst[1];
      var _ad = useState(""), archiveDate = _ad[0], setArchiveDate = _ad[1];
      var _am = useState(""), archiveMsg = _am[0], setArchiveMsg = _am[1];

      function loadRoles() {
        apiCall("GET", "/api/roles").then(function (r) {
          if (r && r.ok) { setRoles(r); if (!roleSel) setRoleSel(r.activeRole || r.currentRole || "coder"); }
        }).catch(function () {});
        apiCall("GET", "/api/relay/status").then(function (r) { if (r && r.ok) setRelay(r); }).catch(function () {});
        apiCall("GET", "/api/state").then(function (r) { if (r && r.ok) setSmState(r); }).catch(function () {});
        apiCall("GET", "/api/a2a/status").then(function (r) { if (r && r.ok) setA2a(r); }).catch(function () {});
        apiCall("GET", "/api/a2a/tokens").then(function (r) { if (r && r.ok) setA2aTokens(r); }).catch(function () {});
        apiCall("GET", "/api/members").then(function (r) { if (r && r.ok) setMembers(r); }).catch(function () {});
        apiCall("GET", "/api/team").then(function (r) { if (r && r.ok) setTeamCfg(r.team); }).catch(function () {});
        apiCall("GET", "/api/providers").then(function (r) {
          if (!r || !r.ok) return;
          setProviders(r);
          if (!providerSel && r.providers && r.providers[0]) {
            setProviderSel(r.providers[0].id);
            setModelSel((r.providers[0].models || [])[0] || "");
          }
        }).catch(function () {});
        apiCall("GET", "/api/memory/config").then(function (r) { if (r && r.ok) setMemCfg(r.config); }).catch(function () {});
      }
      useEffect(function () { loadRoles(); }, []);

      function applyRole() {
        if (!roleSel) return;
        if (!window.confirm("切换角色需要新会话并重启 dsh/MMCAS。继续切换到 " + roleSel + "？")) return;
        apiCall("POST", "/api/roles/switch", { role: roleSel, force: false }).then(function (r) {
          if (r && r.ok) { setMsg(r.note || "角色已切换"); loadRoles(); }
          else setMsg((r && r.error) || "切换失败");
        }).catch(function (e) { setMsg(String(e)); });
      }
      function doctor() {
        apiCall("GET", "/api/transport/doctor").then(function (r) {
          if (!r || r.error) { setMsg((r && r.error) || "体检失败"); return; }
          var fail = (r.checks || []).filter(function (c) { return c.status === "fail"; });
          var warn = (r.checks || []).filter(function (c) { return c.status === "warn"; });
          setMsg((r.ok ? "传输体检通过" : "传输体检失败") + " · " + r.profile
            + (fail.length ? " · 失败 " + fail.map(function (c) { return c.id; }).join(",") : "")
            + (warn.length ? " · 提醒 " + warn.map(function (c) { return c.id; }).join(",") : ""));
        }).catch(function (e) { setMsg(String(e)); });
      }
      function backup() {
        apiCall("POST", "/api/relay/backup", {}).then(function (r) {
          if (r && r.ok) setMsg("备份已导出：" + r.file);
          else setMsg((r && r.error) || "备份失败");
        }).catch(function (e) { setMsg(String(e)); });
      }
      function tokenAction(action) {
        if (!tokenRole) return;
        if (!window.confirm((action === "revoke" ? "吊销 " : "轮换 ") + tokenRole + " 的 A2A token？")) return;
        apiCall("POST", "/api/a2a/tokens/" + action, { role: tokenRole }).then(function (r) {
          if (r && r.ok) { setTokenMsg(action + " 成功：" + tokenRole); loadRoles(); }
          else setTokenMsg((r && r.error) || "token 操作失败");
        }).catch(function (e) { setTokenMsg(String(e)); });
      }
      function saveTeamPatch(patch) {
        if (!teamCfg) { setMsg("team.json 尚未读取"); return; }
        var next = JSON.parse(JSON.stringify(teamCfg));
        Object.keys(patch).forEach(function (key) {
          if (patch[key] && typeof patch[key] === "object" && !Array.isArray(patch[key])) {
            next[key] = Object.assign({}, next[key] || {}, patch[key]);
          } else next[key] = patch[key];
        });
        apiCall("POST", "/api/team", next).then(function (r) {
          if (r && r.ok) { setTeamCfg(r.team); setMsg("团队设置已保存"); loadRoles(); }
          else setMsg((r && r.error) || "团队设置保存失败");
        }).catch(function (e) { setMsg(String(e)); });
      }
      function saveConnections() {
        saveTeamPatch({
          repo: (teamCfg && teamCfg.repo) || "",
          tailscale: { enabled: !!(teamCfg && teamCfg.tailscale && teamCfg.tailscale.enabled) },
          sync: { hint: !(teamCfg && teamCfg.sync && teamCfg.sync.hint === false) },
          stage: { stallMin: Number(teamCfg && teamCfg.stage && teamCfg.stage.stallMin) || 30 },
          transport: {
            profile: teamCfg && teamCfg.transport ? teamCfg.transport.profile : "github-only",
            relay: teamCfg && teamCfg.transport ? (teamCfg.transport.relay || {}) : {},
            overrides: teamCfg && teamCfg.transport ? (teamCfg.transport.overrides || {}) : {},
          },
        });
      }
      function saveExperts() {
        if (!teamCfg || !teamCfg.experts) { setMsg("team.json 尚未读取"); return; }
        saveTeamPatch({ experts: JSON.parse(JSON.stringify(teamCfg.experts)) });
      }
      function savePermissions() {
        saveTeamPatch({ permissions: { mode: teamCfg && teamCfg.permissions ? teamCfg.permissions.mode : "legacy" } });
      }
      function providerActive() {
        if (!providers) return null;
        return (providers.providers || []).filter(function (p) { return p.id === providerSel; })[0] || null;
      }
      function switchProvider(dryRun) {
        if (!providerSel) { setMsg("请选择 API 来源"); return; }
        apiCall("POST", "/api/providers/switch", { id: providerSel, model: modelSel, dryRun: !!dryRun }).then(function (r) {
          if (r && r.ok) setMsg((dryRun ? "模型配置校验通过" : "模型配置已应用") + (r.out ? "：" + r.out : ""));
          else setMsg((r && r.error) || "模型配置失败");
        }).catch(function (e) { setMsg(String(e)); });
      }
      function saveMemory() {
        if (!memCfg) return;
        apiCall("PUT", "/api/memory/config", memCfg).then(function (r) {
          if (r && r.ok) { setMemCfg(r.config); setMsg("记忆配置已保存"); }
          else setMsg((r && r.error) || "记忆配置保存失败");
        }).catch(function (e) { setMsg(String(e)); });
      }
      function loadMemoryStats() {
        apiCall("GET", "/api/memory/stats?staleDays=30").then(function (r) {
          if (r && r.ok) setMemStats(r);
          else setMsg((r && r.error) || "记忆统计失败");
        }).catch(function (e) { setMsg(String(e)); });
      }
      function archiveMemory() {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(archiveDate)) { setArchiveMsg("日期需为 YYYY-MM-DD"); return; }
        apiCall("POST", "/api/memory/archive", { before: archiveDate, apply: false }).then(function (r) {
          if (!r || !r.ok) { setArchiveMsg((r && r.error) || "归档预检失败"); return; }
          var count = (r.items || []).length;
          if (!window.confirm("将归档 " + count + " 个文件到 archive/，继续？")) return;
          apiCall("POST", "/api/memory/archive", { before: archiveDate, apply: true }).then(function (r2) {
            setArchiveMsg(r2 && r2.ok ? ("已归档 " + ((r2.items || []).length) + " 个文件") : ((r2 && r2.error) || "归档失败"));
            if (r2 && r2.ok) loadMemoryStats();
          }).catch(function (e) { setArchiveMsg(String(e)); });
        }).catch(function (e) { setArchiveMsg(String(e)); });
      }

      var roleUi = el("div", { className: "mmcas-mem" },
        el("div", { className: "mmcas-sec" }, "角色与预设"),
        roles ? el("div", { className: "mmcas-sync" }, "当前面板角色 " + roles.currentRole + " · active " + roles.activeRole
          + " · preset " + (roles.presets.length ? roles.presets.join(", ") : "未生成")
          + (roles.versions && roles.versions[roles.activeRole] ? " · version " + (roles.versions[roles.activeRole].description || "") : "")) : el("div", { className: "mmcas-empty" }, "读取中…"),
        el("div", { className: "mmcas-row" },
          el("select", { className: "mmcas-select", value: roleSel, onChange: function (e) { setRoleSel(e.target.value); } },
            (roles && roles.available ? roles.available : ["modeler", "coder", "writer"]).map(function (r) { return el("option", { key: r, value: r }, r); })
          ),
          el("button", { className: "mmcas-btn-primary", onClick: applyRole, disabled: !(roles && roles.canSwitch) }, "切换角色"),
          el("span", { className: "mmcas-sync" }, roles && roles.canSwitch ? "需新会话 + 重启" : "需先生成三角色 preset")
        ),
        el("div", { className: "mmcas-row" },
          el("span", { className: "mmcas-label" }, "角色模型"),
          el("input", {
            className: "mmcas-input",
            value: ((teamCfg && teamCfg.roleModels) || {})[roleSel] || "",
            placeholder: "留空=沿用 profile 默认模型",
            onChange: function (e) {
              var next = Object.assign({}, (teamCfg && teamCfg.roleModels) || {});
              next[roleSel] = e.target.value;
              setTeamCfg(Object.assign({}, teamCfg || {}, { roleModels: next }));
            }
          }),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { saveTeamPatch({ roleModels: (teamCfg && teamCfg.roleModels) || {} }); } }, "保存角色模型")
        ),
        roles && roles.note ? el("div", { className: "mmcas-sync" }, roles.note) : null
      );
      var relayUi = el("div", { className: "mmcas-mem" },
        el("div", { className: "mmcas-sec" }, "传输与 relay"),
        relay ? el("div", { className: "mmcas-sync" }, "profile " + relay.relay.profile
          + " · relay " + (relay.relay.enabled ? (relay.relay.url || "已启用") : "未启用")
          + (relay.backup ? " · 上次备份 " + relay.backup.at : "")) : el("div", { className: "mmcas-empty" }, "读取中…"),
        el("div", { className: "mmcas-row" },
          el("button", { className: "mmcas-btn-ghost", onClick: doctor }, "传输体检"),
          el("button", { className: "mmcas-btn-ghost", onClick: backup }, "导出 relay 备份")
        ),
        el("div", { className: "mmcas-sync" }, "团队设置、成员认领、邀请码在“总控 → 团队设置”。")
      );
      var tc = teamCfg || {};
      var tr = tc.transport || { profile: "github-only", relay: {} };
      var ov = tr.overrides || {};
      function setTransportOverride(key, value) {
        var next = Object.assign({}, ov);
        if (value === undefined || value === true) delete next[key];
        else next[key] = value;
        setTeamCfg(Object.assign({}, tc, { transport: Object.assign({}, tr, { overrides: next }) }));
      }
      var overrideKeys = [
        ["github", "GitHub"],
        ["tailscale", "Tailscale"],
        ["a2a", "A2A"],
        ["relay", "Relay"],
        ["syncHint", "sync hint"]
      ];
      var connectionsUi = el("div", { className: "mmcas-mem" },
        el("div", { className: "mmcas-sec" }, "Connections / 连接"),
        el("div", { className: "mmcas-row" },
          el("span", { className: "mmcas-label" }, "Repo"),
          el("input", { className: "mmcas-input", value: tc.repo || "", placeholder: "git@github.com:org/team.git", onChange: function (e) { setTeamCfg(Object.assign({}, tc, { repo: e.target.value })); } })
        ),
        el("div", { className: "mmcas-row" },
          el("label", { className: "mmcas-sync" },
            el("input", { type: "checkbox", checked: !!(tc.tailscale && tc.tailscale.enabled), onChange: function (e) { setTeamCfg(Object.assign({}, tc, { tailscale: { enabled: e.target.checked } })); } }),
            " 启用 Tailscale"
          ),
          el("select", { className: "mmcas-select", value: tr.profile || "github-only", onChange: function (e) { setTeamCfg(Object.assign({}, tc, { transport: Object.assign({}, tr, { profile: e.target.value }) })); } },
            el("option", { value: "github-only" }, "仅 GitHub"),
            el("option", { value: "tailscale-hybrid" }, "Tailscale 混合"),
            el("option", { value: "relay-hybrid" }, "Relay 混合"),
            el("option", { value: "relay-only" }, "仅 Relay（实验性）")
          )
        ),
        el("div", { className: "mmcas-row" },
          el("span", { className: "mmcas-label" }, "Relay"),
          el("input", { className: "mmcas-input", value: (tr.relay && tr.relay.url) || "", placeholder: "ssh://relay-host/path 或 file://C:/path", onChange: function (e) { setTeamCfg(Object.assign({}, tc, { transport: Object.assign({}, tr, { relay: Object.assign({}, tr.relay || {}, { url: e.target.value }) }) })); } })
        ),
        el("div", { className: "mmcas-sec" }, "高级覆盖（默认继承 preset）"),
        el("div", { className: "mmcas-row" },
          overrideKeys.map(function (pair) {
            var key = pair[0];
            return el("label", { className: "mmcas-sync", key: key },
              el("input", { type: "checkbox", checked: ov[key] !== false, onChange: function (e) { setTransportOverride(key, e.target.checked ? undefined : false); } }),
              " " + pair[1]
            );
          })
        ),
        el("div", { className: "mmcas-row" },
          el("span", { className: "mmcas-label" }, "事实源"),
          el("select", { className: "mmcas-select", value: ov.factSource || tr.factSource || "github", onChange: function (e) { setTransportOverride("factSource", e.target.value); } },
            el("option", { value: "github" }, "github"),
            el("option", { value: "relay" }, "relay")
          ),
          el("span", { className: "mmcas-label" }, "快路径"),
          el("select", { className: "mmcas-select", value: ov.fastPath || tr.fastPath || "none", onChange: function (e) { setTransportOverride("fastPath", e.target.value); } },
            el("option", { value: "none" }, "none"),
            el("option", { value: "a2a" }, "a2a"),
            el("option", { value: "relay" }, "relay")
          )
        ),
        el("div", { className: "mmcas-row" },
          el("label", { className: "mmcas-sync" },
            el("input", { type: "checkbox", checked: !(tc.sync && tc.sync.hint === false), onChange: function (e) { setTeamCfg(Object.assign({}, tc, { sync: { hint: e.target.checked } })); } }),
            " sync hint"
          ),
          el("span", { className: "mmcas-label" }, "停摆阈值(分)"),
          el("input", { className: "mmcas-input", style: { width: "80px", flex: "none" }, value: (tc.stage && tc.stage.stallMin) || 30, onChange: function (e) { setTeamCfg(Object.assign({}, tc, { stage: { stallMin: Number(e.target.value) || 30 } })); } })
        ),
        el("div", { className: "mmcas-sync" },
          "A2A " + (a2a && a2a.running ? "on" : "off") + (a2a && a2a.peers ? " / peers " + Object.keys(a2a.peers).length : "")
          + " · sync " + ((smState && smState.sync && smState.sync.note) || "未知")),
        el("div", { className: "mmcas-row" },
          el("button", { className: "mmcas-btn-primary", onClick: saveConnections }, "保存连接"),
          el("button", { className: "mmcas-btn-ghost", onClick: doctor }, "传输体检"),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { if (props.onOpen) props.onOpen("overview"); } }, "成员/邀请")
        )
      );
      var ex = tc.experts || {};
      var exHa = ex.ha || {};
      var exGuide = ex.guide || {};
      var exReviewer = ex.reviewer || {};
      function setExpertModeField(mode, key, value) {
        var item = Object.assign({}, ex[mode] || {});
        item[key] = value;
        var next = Object.assign({}, ex);
        next[mode] = item;
        setTeamCfg(Object.assign({}, tc, { experts: next }));
      }
      var expertUi = el("div", { className: "mmcas-mem" },
        el("div", { className: "mmcas-sec" }, "Experts / 专家"),
        el("div", { className: "mmcas-sync" },
          smState && smState.experts
            ? "当前 host " + (smState.experts.host || "-") + " · mode " + (smState.experts.mode || "off")
              + " · " + (smState.experts.isHost ? "本机" : "远端")
              + (smState.experts.pending ? " · 待处理 " + smState.experts.pending : "")
            : "未读取"),
        el("div", { className: "mmcas-row" },
          el("span", { className: "mmcas-label" }, "宿主"),
          el("select", { className: "mmcas-select", value: ex.host || "", onChange: function (e) { setTeamCfg(Object.assign({}, tc, { experts: Object.assign({}, ex, { host: e.target.value }) })); } },
            el("option", { value: "" }, "未指定"),
            ["modeler", "coder", "writer"].map(function (r) { return el("option", { key: r, value: r }, r); })
          ),
          el("span", { className: "mmcas-label" }, "模式"),
          el("select", { className: "mmcas-select", value: ex.mode || "observe", onChange: function (e) { setTeamCfg(Object.assign({}, tc, { experts: Object.assign({}, ex, { mode: e.target.value }) })); } },
            el("option", { value: "off" }, "off"),
            el("option", { value: "observe" }, "observe"),
            el("option", { value: "notify" }, "notify"),
            el("option", { value: "auto" }, "auto")
          )
        ),
        el("div", { className: "mmcas-row" },
          el("label", { className: "mmcas-sync" },
            el("input", { type: "checkbox", checked: exHa.enabled === true, onChange: function (e) { setTeamCfg(Object.assign({}, tc, { experts: Object.assign({}, ex, { ha: Object.assign({}, exHa, { enabled: e.target.checked }) }) })); } }),
            " 跨宿主 HA"
          ),
          el("input", { className: "mmcas-input", value: (exHa.candidates || []).join(","), placeholder: "候选宿主，如 coder,modeler", onChange: function (e) { setTeamCfg(Object.assign({}, tc, { experts: Object.assign({}, ex, { ha: Object.assign({}, exHa, { candidates: e.target.value.split(",").map(function (x) { return x.trim(); }).filter(Boolean) }) }) })); } })
        ),
        el("div", { className: "mmcas-row" },
          el("label", { className: "mmcas-sync" },
            el("input", { type: "checkbox", checked: exGuide.enabled === true, onChange: function (e) { setExpertModeField("guide", "enabled", e.target.checked); } }),
            " Guide"
          ),
          el("span", { className: "mmcas-label" }, "日预算¥"),
          el("input", { className: "mmcas-input", style: { width: "80px", flex: "none" }, value: exGuide.dailyBudgetCny === undefined ? 50 : exGuide.dailyBudgetCny, onChange: function (e) { setExpertModeField("guide", "dailyBudgetCny", Number(e.target.value) || 0); } }),
          el("span", { className: "mmcas-label" }, "触发器"),
          el("input", { className: "mmcas-input", value: (exGuide.triggers || []).join(","), placeholder: "card.created:P0,deps.changed", onChange: function (e) { setExpertModeField("guide", "triggers", e.target.value.split(",").map(function (x) { return x.trim(); }).filter(Boolean)); } })
        ),
        el("div", { className: "mmcas-row" },
          el("label", { className: "mmcas-sync" },
            el("input", { type: "checkbox", checked: exReviewer.enabled === true, onChange: function (e) { setExpertModeField("reviewer", "enabled", e.target.checked); } }),
            " Reviewer"
          ),
          el("span", { className: "mmcas-label" }, "日预算¥"),
          el("input", { className: "mmcas-input", style: { width: "80px", flex: "none" }, value: exReviewer.dailyBudgetCny === undefined ? 30 : exReviewer.dailyBudgetCny, onChange: function (e) { setExpertModeField("reviewer", "dailyBudgetCny", Number(e.target.value) || 0); } }),
          el("span", { className: "mmcas-label" }, "触发器"),
          el("input", { className: "mmcas-input", value: (exReviewer.triggers || []).join(","), placeholder: "card.done:model,card.rework", onChange: function (e) { setExpertModeField("reviewer", "triggers", e.target.value.split(",").map(function (x) { return x.trim(); }).filter(Boolean)); } })
        ),
        el("div", { className: "mmcas-row" },
          el("button", { className: "mmcas-btn-primary", onClick: saveExperts }, "保存专家设置"),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { if (props.onOpen) props.onOpen("guide"); } }, "指导室 / 预算"),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { if (props.onOpen) props.onOpen("audit"); } }, "审核室 / 预算")
        )
      );
      var activeProvider = providerActive();
      var modelsUi = el("div", { className: "mmcas-mem" },
        el("div", { className: "mmcas-sec" }, "Models / 模型来源"),
        el("div", { className: "mmcas-row" },
          el("span", { className: "mmcas-label" }, "API 来源"),
          el("select", {
            className: "mmcas-select",
            value: providerSel || "",
            onChange: function (e) {
              var id = e.target.value;
              setProviderSel(id);
              var p = ((providers && providers.providers) || []).filter(function (x) { return x.id === id; })[0];
              setModelSel((p && p.models && p.models[0]) || "");
            }
          },
            ((providers && providers.providers) || []).map(function (p) { return el("option", { key: p.id, value: p.id }, p.id + " · " + (p.name || "")); })
          ),
          el("span", { className: "mmcas-label" }, "模型"),
          el("select", { className: "mmcas-select", value: modelSel || "", onChange: function (e) { setModelSel(e.target.value); } },
            ((activeProvider && activeProvider.models) || []).map(function (m) { return el("option", { key: m, value: m }, m); })
          )
        ),
        el("div", { className: "mmcas-sync" },
          (activeProvider ? ("endpoint " + (activeProvider.base_url || "-") + " · key " + (activeProvider.hasKey ? "已配置" : "未配置")) : "providers.yaml 未读取")
          + " · Guide " + (((smState && smState.team && smState.team.experts && smState.team.experts.guide) || {}).model || "未配置")
          + " · Reviewer " + (((smState && smState.team && smState.team.experts && smState.team.experts.reviewer) || {}).model || "未配置")),
        el("div", { className: "mmcas-row" },
          el("button", { className: "mmcas-btn-primary", onClick: function () { switchProvider(false); }, disabled: !providerSel }, "应用模型配置"),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { switchProvider(true); }, disabled: !providerSel }, "校验（dry-run）"),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { if (props.onOpen) props.onOpen("guide"); } }, "配置 Guide"),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { if (props.onOpen) props.onOpen("audit"); } }, "配置 Reviewer")
        )
      );
      var securityUi = el("div", { className: "mmcas-mem" },
        el("div", { className: "mmcas-sec" }, "Security / 安全与成员"),
        el("div", { className: "mmcas-sync" },
          "能力 " + Object.keys((smState && smState.capabilities) || {}).filter(function (k) { return smState.capabilities[k] === true; }).join(",")
          + (members && members.roster ? " · 成员 " + members.roster.members.length : "")
          + (smState && smState.remote && smState.remote.leases ? " · remote lease " + smState.remote.leases.length : "")),
        el("div", { className: "mmcas-row" },
          el("span", { className: "mmcas-label" }, "权限模式"),
          el("select", { className: "mmcas-select", value: (tc.permissions && tc.permissions.mode) || "legacy", onChange: function (e) { setTeamCfg(Object.assign({}, tc, { permissions: Object.assign({}, tc.permissions || {}, { mode: e.target.value }) })); } },
            el("option", { value: "legacy" }, "legacy"),
            el("option", { value: "equal" }, "equal")
          ),
          el("button", { className: "mmcas-btn-primary", onClick: savePermissions }, "保存权限"),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { if (props.onOpen) props.onOpen("overview"); } }, "成员/邀请")
        ),
        a2aTokens ? el("div", { className: "mmcas-row" },
          el("select", { className: "mmcas-select", value: tokenRole, onChange: function (e) { setTokenRole(e.target.value); } },
            ["modeler", "coder", "writer", "guide", "reviewer"].map(function (r) { return el("option", { key: r, value: r }, r); })
          ),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { tokenAction("rotate"); } }, "轮换 token"),
          el("button", { className: "mmcas-btn-danger", onClick: function () { tokenAction("revoke"); } }, "吊销 token"),
          el("span", { className: "mmcas-sync" }, "已配 " + (a2aTokens.roles || []).join(","))
        ) : null,
        tokenMsg ? el("div", { className: "mmcas-sync" }, tokenMsg) : null
      );
      var mc = memCfg || { provider: "hash", endpoint: "", model: "", apiKeyEnv: "", dim: 0, batchSize: 0, timeoutMs: 0, maxChars: 0 };
      var memoryUi = el("div", { className: "mmcas-mem" },
        el("div", { className: "mmcas-sec" }, "Memory / 记忆与水印"),
        el("div", { className: "mmcas-sync" }, "上下文会话 " + (((smState && smState.tokens) || []).length) + " 个；索引缓存于 MMCAS_HOME，不随 git 同步。"),
        el("div", { className: "mmcas-row" },
          el("span", { className: "mmcas-label" }, "向量"),
          el("select", { className: "mmcas-select", value: mc.provider || "hash", onChange: function (e) { setMemCfg(Object.assign({}, mc, { provider: e.target.value })); } },
            el("option", { value: "hash" }, "本地 hash/TF-IDF"),
            el("option", { value: "openai" }, "OpenAI 兼容 embeddings")
          )
        ),
        mc.provider === "openai" ? el("div", null,
          el("div", { className: "mmcas-row" },
            el("span", { className: "mmcas-label" }, "Endpoint"),
            el("input", { className: "mmcas-input", value: mc.endpoint || "", placeholder: "https://api.example.com/v1/embeddings", onChange: function (e) { setMemCfg(Object.assign({}, mc, { endpoint: e.target.value })); } })
          ),
          el("div", { className: "mmcas-row" },
            el("span", { className: "mmcas-label" }, "Model"),
            el("input", { className: "mmcas-input", value: mc.model || "", onChange: function (e) { setMemCfg(Object.assign({}, mc, { model: e.target.value })); } }),
            el("span", { className: "mmcas-label" }, "Dim"),
            el("input", { className: "mmcas-input", style: { width: "80px", flex: "none" }, value: mc.dim || 0, onChange: function (e) { setMemCfg(Object.assign({}, mc, { dim: Number(e.target.value) || 0 })); } })
          ),
          el("div", { className: "mmcas-row" },
            el("span", { className: "mmcas-label" }, "Key Env"),
            el("input", { className: "mmcas-input", value: mc.apiKeyEnv || "", placeholder: "EMBEDDINGS_API_KEY", onChange: function (e) { setMemCfg(Object.assign({}, mc, { apiKeyEnv: e.target.value })); } })
          )
        ) : null,
        el("div", { className: "mmcas-row" },
          el("button", { className: "mmcas-btn-primary", onClick: saveMemory }, "保存记忆配置"),
          el("button", { className: "mmcas-btn-ghost", onClick: loadMemoryStats }, "索引统计"),
          el("button", { className: "mmcas-btn-ghost", onClick: function () { if (props.onOpen) props.onOpen("memory"); } }, "打开共享记忆")
        ),
        memStats ? el("div", { className: "mmcas-sync" }, "docs " + (memStats.docs === undefined ? "-" : memStats.docs) + " · stale " + (memStats.staleDocs === undefined ? "-" : memStats.staleDocs) + " · oldest " + (memStats.oldestDate || "-")) : null,
        el("div", { className: "mmcas-row" },
          el("span", { className: "mmcas-label" }, "归档日期"),
          el("input", { className: "mmcas-input", value: archiveDate, placeholder: "YYYY-MM-DD", onChange: function (e) { setArchiveDate(e.target.value); } }),
          el("button", { className: "mmcas-btn-ghost", onClick: archiveMemory }, "归档旧记忆")
        ),
        archiveMsg ? el("div", { className: "mmcas-sync" }, archiveMsg) : null
      );
      return el(Fragment, null,
        roleUi,
        relayUi,
        connectionsUi,
        expertUi,
        modelsUi,
        securityUi,
        memoryUi,
        msg ? el("div", { className: "mmcas-sync" }, msg) : null
      );
    }

    // ---------- 抽屉壳 ----------
    function Drawer(props) {
      var title = props.panel === "overview" ? "总控" : props.panel === "board" ? "任务看板" : props.panel === "audit" ? "审核室" : props.panel === "guide" ? "指导室" : props.panel === "terminal" ? "终端" : props.panel === "settings" ? "设置" : "共享记忆";
      var body = props.panel === "overview" ? el(Overview)
        : props.panel === "board" ? el(Board)
        : props.panel === "audit" ? el(AuditRoom)
        : props.panel === "guide" ? el(GuideRoom)
        : props.panel === "terminal" ? el(TerminalRoom)
        : props.panel === "settings" ? el(SettingsRoom, { onOpen: props.onOpen })
        : el(Memory);
      return el(Fragment, null,
        el("div", { className: "mmcas-mask", onClick: props.onClose }),
        el("div", { className: "mmcas-drawer" },
          el("div", { className: "mmcas-head" },
            el("h3", null, "MMCAS · " + title),
            el("button", { className: "mmcas-close", onClick: props.onClose }, "✕")
          ),
          el("div", { className: "mmcas-body" }, body)
        )
      );
    }

    function Btn(props) {
      return el("button", {
        className: "mmcas-btn",
        "aria-label": "MMCAS " + props.label,
        title: "MMCAS " + props.label,
        onClick: props.onClick
      },
        el("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2" },
          React.createElement(props.icon, null)
        ),
        props.label
      );
    }
    var ICONS = {
      overview: "g", board: "b", memory: "m"
    };
    function iconShape(kind) {
      if (kind === "board") return el(Fragment, null,
        el("rect", { x: "3", y: "3", width: "7", height: "14", rx: "2" }),
        el("rect", { x: "14", y: "3", width: "7", height: "9", rx: "2" }),
        el("rect", { x: "14", y: "16", width: "7", height: "5", rx: "2" }));
      if (kind === "memory") return el(Fragment, null,
        el("circle", { cx: "12", cy: "12", r: "9" }),
        el("path", { d: "M12 7v5l3 2" }));
      if (kind === "audit") return el(Fragment, null,
        el("path", { d: "M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" }),
        el("path", { d: "M9 12l2 2 4-4" }));
      if (kind === "guide") return el(Fragment, null,
        el("path", { d: "M12 3a6 6 0 0 0-3 11v3h6v-3a6 6 0 0 0-3-11z" }),
        el("path", { d: "M10 20h4M10 17h4" }));
      if (kind === "terminal") return el(Fragment, null,
        el("rect", { x: "3", y: "4", width: "18", height: "16", rx: "2" }),
        el("path", { d: "M7 9l3 3-3 3M13 15h4" }));
      if (kind === "settings") return el(Fragment, null,
        el("circle", { cx: "12", cy: "12", r: "3" }),
        el("path", { d: "M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1" }));
      return el(Fragment, null,
        el("rect", { x: "4", y: "5", width: "16", height: "10", rx: "2" }),
        el("path", { d: "M8 19h8M12 15v4" }));
    }

    function TriggerGroup() {
      var _p = useState(null), panel = _p[0], setPanel = _p[1];
      var _r = useState("modeler"), role = _r[0], setRole = _r[1];
      var _cap = useState(null), capsState = _cap[0], setCapsState = _cap[1];

      useEffect(function () {
        // 读角色与能力位：按钮可见性由 team.json/legacy 决定
        fetch(API + "/api/state").then(function (r) { return r.json(); }).then(function (s) {
          if (s && s.role) setRole(s.role);
          if (s && s.capabilities) setCapsState(s.capabilities);
        }).catch(function () {});
      }, []);

      function openPanel(k) { setPanel(panel === k ? null : k); }

      useEffect(function () {
        // 把按钮组移动到 New Session 按钮下方。
        // dsh 0.2.1+ 的按钮文案会跟随 locale，且 CSS Module 类名带 hash；
        // 因此同时用多语言文案和 `_newSession` 类名后缀匹配，找不到就留在 footer slot。
        var NEW_SESSION_TEXT = /^(new session|new conversation|新建会话|新建对话|新会话)$/i;
        function isNewSessionButton(b) {
          if (!b || b.getAttribute("data-mmcas-btns") !== null) return false;
          var text = String(b.textContent || "").replace(/\s+/g, " ").trim();
          if (NEW_SESSION_TEXT.test(text)) return true;
          var cls = String(b.className || "");
          return /(^|[\s_-])newSession($|[\s_-])/.test(cls);
        }
        function relocate() {
          var wrap = document.querySelector("[data-mmcas-btns]");
          if (!wrap) return;
          var ns = Array.prototype.slice.call(document.querySelectorAll("button")).find(isNewSessionButton);
          if (!ns) return;
          if (ns.nextSibling === wrap) return;
          ns.parentNode.insertBefore(wrap, ns.nextSibling);
        }
        relocate();
        var mo = new MutationObserver(relocate);
        mo.observe(document.body, { childList: true, subtree: true });
        return function () { mo.disconnect(); };
      }, []);

      var btn = function (kind, label) {
        return el(Btn, {
          key: kind, label: label, icon: function () { return iconShape(kind); },
          onClick: function () { openPanel(kind); }
        });
      };

      // 能力感知：全员四按钮（总控/看板/记忆/审核室）；指导室/终端由能力位控制
      var triggerCaps = capsOf({ capabilities: capsState, role: role });
      var buttons = [btn("overview", "总控"), btn("board", "任务看板"), btn("memory", "共享记忆"), btn("audit", "审核室")];
      if (triggerCaps.requestGuide) buttons.push(btn("guide", "指导室"));
      if (triggerCaps.terminal) buttons.push(btn("terminal", "终端"));
      buttons.push(btn("settings", "设置"));

      return el(Fragment, null,
        el("div", { className: "mmcas-wrap", "data-mmcas-btns": "1" }, buttons),
        panel ? el(Drawer, { panel: panel, onOpen: openPanel, onClose: function () { setPanel(null); } }) : null
      );
    }

    function apply(ctx) {
      ctx.slots.inject("sidebar.footer.action", function () {
        return ctx.slots.register({
          name: "sidebar.footer.action",
          id: "mmcas.command-center",
          order: 100,
          inject: function () { return {}; }
        }, TriggerGroup);
      });
    }

    return { apply: apply, inject: ["slots"] };
  }
});
