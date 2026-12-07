import { useEffect, useRef, useState } from "react";
import { socket } from "../socket";
import { CHAT_TEXT } from "../lib/chatStrings";

const LANG_KEY = "medilink-chat-lang";
const MAX_LEN = 300;
const hasHindi = (s) => /[\u0900-\u097F]/.test(s);

// crypto.randomUUID needs https; this works on plain http (phone on Wi-Fi) too
const makeId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function readLang() {
  try {
    return localStorage.getItem(LANG_KEY) === "hi" ? "hi" : "en";
  } catch {
    return "en";
  }
}

// Free translation service, no key needed
async function translateText(text, from, to) {
  const url =
    "https://api.mymemory.translated.net/get?q=" +
    encodeURIComponent(text) +
    "&langpair=" +
    from +
    "|" +
    to;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const data = await res.json();
  const out = data?.responseData?.translatedText;
  if (!out) throw new Error("empty translation");
  return out;
}

export default function Chat({ role }) {
  const [lang, setLang] = useState(readLang);
  const [open, setOpen] = useState(true);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [unread, setUnread] = useState(0);
  const [listening, setListening] = useState(false);
  const [note, setNote] = useState("");
  const [translated, setTranslated] = useState({}); // id -> "loading" | "error" | { text }
  const bodyRef = useRef(null);
  const openRef = useRef(true);
  const recRef = useRef(null);
  const t = CHAT_TEXT[lang];

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  // Messages from the other person
  useEffect(() => {
    const onChat = (msg) => {
      setMessages((prev) => [...prev, { ...msg, mine: false }]);
      if (!openRef.current) setUnread((n) => n + 1);
    };
    socket.on("chat", onChat);
    return () => socket.off("chat", onChat);
  }, []);

  // Keep the newest message in view (scrolls only the chat box, not the page)
  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, open, translated]);

  // Stop the microphone if the chat closes
  useEffect(() => () => recRef.current?.stop?.(), []);

  function chooseLang(next) {
    setLang(next);
    setNote("");
    try {
      localStorage.setItem(LANG_KEY, next);
    } catch {
      /* storage blocked: the choice just is not remembered */
    }
  }

  function toggleOpen() {
    setOpen((v) => !v);
    setUnread(0);
  }

  function send() {
    const body = text.trim().slice(0, MAX_LEN);
    if (!body) return;
    const msg = { id: makeId(), text: body };
    socket.emit("chat", msg);
    setMessages((prev) => [...prev, { ...msg, role, ts: Date.now(), mine: true }]);
    setText("");
    setNote("");
  }

  function onKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  // Speak instead of typing (Hindi or English, following the language buttons)
  function toggleVoice() {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      setNote(t.noVoice);
      return;
    }
    const rec = new SR();
    rec.lang = lang === "hi" ? "hi-IN" : "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const said = e.results[0][0].transcript;
      setText((prev) => `${prev} ${said}`.trim().slice(0, MAX_LEN));
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setNote("");
    setListening(true);
    rec.start();
  }

  // Hindi message -> English, anything else -> Hindi. Click again to hide.
  async function toggleTranslate(m) {
    const cur = translated[m.id];
    if (cur === "loading") return;
    if (cur && cur !== "error") {
      setTranslated((p) => {
        const rest = { ...p };
        delete rest[m.id];
        return rest;
      });
      return;
    }
    setTranslated((p) => ({ ...p, [m.id]: "loading" }));
    try {
      const from = hasHindi(m.text) ? "hi" : "en";
      const out = await translateText(m.text, from, from === "hi" ? "en" : "hi");
      setTranslated((p) => ({ ...p, [m.id]: { text: out } }));
    } catch {
      setTranslated((p) => ({ ...p, [m.id]: "error" }));
    }
  }

  const timeStr = (ts) =>
    new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  return (
    <section className="chat" lang={lang}>
      <div className="chat-head">
        <strong>
          {t.title}
          {!open && unread > 0 && <span className="chat-unread">{unread}</span>}
        </strong>
        <div className="chat-head-btns">
          <div className="chat-lang" role="group" aria-label="Language">
            <button
              type="button"
              className={lang === "en" ? "active" : ""}
              onClick={() => chooseLang("en")}
            >
              EN
            </button>
            <button
              type="button"
              className={lang === "hi" ? "active" : ""}
              onClick={() => chooseLang("hi")}
            >
              हिंदी
            </button>
          </div>
          <button type="button" className="chat-toggle" onClick={toggleOpen}>
            {open ? t.hide : t.show}
          </button>
        </div>
      </div>

      {open && (
        <>
          <div className="chat-body" ref={bodyRef}>
            {messages.length === 0 && <p className="chat-empty">{t.empty}</p>}
            {messages.map((m) => {
              const tr = translated[m.id];
              const shown = tr && typeof tr === "object";
              return (
                <div key={m.id} className={`chat-msg ${m.mine ? "mine" : "theirs"}`}>
                  <div className="chat-meta">
                    {m.mine ? t.you : t.roles[m.role] || m.role} · {timeStr(m.ts)}
                  </div>
                  <div className="chat-text">{m.text}</div>
                  {shown && <div className="chat-tr">{tr.text}</div>}
                  {tr === "loading" && <div className="chat-meta">{t.translating}</div>}
                  {tr === "error" && <div className="chat-meta">{t.failed}</div>}
                  <button type="button" className="chat-link" onClick={() => toggleTranslate(m)}>
                    {shown ? t.original : t.translate}
                  </button>
                </div>
              );
            })}
          </div>

          {note && <p className="chat-note">{note}</p>}

          <div className="chat-input">
            <button
              type="button"
              className={`chat-mic${listening ? " on" : ""}`}
              onClick={toggleVoice}
              aria-label={listening ? t.micStop : t.mic}
              title={listening ? t.micStop : t.mic}
            >
              {listening ? "■" : "🎤"}
            </button>
            <textarea
              rows={1}
              maxLength={MAX_LEN}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={t.placeholder}
              lang={lang}
            />
            <button type="button" className="chat-send" onClick={send}>
              {t.send}
            </button>
          </div>
          {lang === "hi" && <p className="chat-tip">{t.hindiTip}</p>}
        </>
      )}
    </section>
  );
}