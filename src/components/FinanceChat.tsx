import { useEffect, useRef, useState, type FormEvent } from 'react';
import { askFinChat, clearFinChat, listFinChat, type FinChat } from '../api/finance';
import { errMsg } from './ui';

const EXAMPLES = ['최근 6개월 동안 무엇이 가장 많이 늘었어?', '지출이 가장 컸던 달은 언제야?', '부채는 어떻게 변하고 있어?'];

/** 자산 기록에 대해 묻고 답 받기. 답은 맥미니 worker가 채우므로 기다리는 동안만 다시 읽는다 */
export function FinanceChat({ onError }: { onError: (m: string) => void }) {
  const [rows, setRows] = useState<FinChat[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const waiting = rows.some((r) => !r.answered_at);

  useEffect(() => {
    listFinChat().then(setRows).catch((e) => onError(errMsg(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => {
      if (!document.hidden) listFinChat().then(setRows).catch(() => {}); // 잠깐 끊겨도 다음 번에 다시
    }, 5000);
    return () => clearInterval(t);
  }, [waiting]);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [rows]);

  const ask = async (q: string) => {
    if (!q.trim() || sending || waiting) return;
    setSending(true);
    try {
      const row = await askFinChat(q.trim());
      setRows((r) => [...r, row]);
      setText('');
    } catch (e) {
      onError(errMsg(e));
    } finally {
      setSending(false);
    }
  };

  const onClear = async () => {
    if (!confirm('지금까지의 질문과 답을 모두 지울까요?')) return;
    try {
      await clearFinChat();
      setRows(await listFinChat());
    } catch (e) {
      onError(errMsg(e));
    }
  };

  return (
    <div className="fin-chat">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3 className="sub-title">질문하기</h3>
        {rows.length > 0 && !waiting && <button type="button" className="link-btn small" onClick={onClear}>대화 지우기</button>}
      </div>
      {rows.length > 0 ? (
        <div className="chat-log" ref={log} aria-live="polite">
          {rows.map((r) => (
            <div key={r.id} className="chat-turn">
              <p className="chat-q">{r.question}</p>
              {r.answered_at ? <p className={`chat-a${r.error ? ' muted' : ''}`}>{r.answer ?? r.error}</p> : <p className="chat-a muted">답을 쓰는 중… (첫 질문은 1분쯤 걸립니다)</p>}
            </div>
          ))}
        </div>
      ) : (
        <div className="chips">
          {EXAMPLES.map((q) => <button key={q} type="button" className="chip" disabled={sending} onClick={() => ask(q)}>{q}</button>)}
        </div>
      )}
      <form className="chat-form" onSubmit={(e: FormEvent) => { e.preventDefault(); ask(text); }}>
        <input value={text} maxLength={1000} placeholder="내 자산 기록에 대해 물어보세요" aria-label="질문" onChange={(e) => setText(e.target.value)} />
        <button className="btn primary" disabled={!text.trim() || sending || waiting}>보내기</button>
      </form>
      <p className="muted small">AI(Gemini)에는 이 대화와 분류별 자산 합계, 월별 수입·지출 총액만 보냅니다. 종목·계좌 이름과 지출 내역은 보내지 않아서 종목별 질문에는 답하지 못합니다.</p>
    </div>
  );
}
