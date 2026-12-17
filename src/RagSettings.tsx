import { useEffect, useState } from "react";
import { clearCloudConfig, getCloudConfig, saveCloudConfig, type CloudConfig } from "./ragApi";
import "./rag-settings.css";

export function RagSettings() {
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  function apply(config: CloudConfig) {
    setBaseUrl(config.baseUrl);
    setModel(config.model);
    setConfigured(config.configured);
    setKey("");
  }
  useEffect(() => {
    const stop = new AbortController();
    getCloudConfig(stop.signal)
      .then(config => { if (!stop.signal.aborted) apply(config); })
      .catch(error => { if (!stop.signal.aborted) setMessage(error.message); })
      .finally(() => { if (!stop.signal.aborted) setBusy(false); });
    return () => stop.abort();
  }, []);
  async function update(clear = false) {
    setBusy(true);
    setMessage("");
    try {
      apply(clear ? await clearCloudConfig() : await saveCloudConfig(baseUrl, model, key));
      setMessage(clear ? "已清除本次会话的云端配置。" : "已保存本次会话的云端配置。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "保存失败，请重试。");
    } finally {
      setBusy(false);
    }
  }
  return <details className="rag-cloud-settings">
    <summary>云端问答设置{configured ? " · 已配置" : ""}</summary>
    <p>用于「综合回答」中的云端选项。连接信息保存在本机服务内存中，重新启动服务后清除。</p>
    <form onSubmit={event => { event.preventDefault(); void update(); }}>
      <fieldset disabled={busy}>
        <label>服务地址<input type="url" placeholder="https://example.com/v1" value={baseUrl}
          onChange={event => setBaseUrl(event.target.value)} required /></label>
        <label>模型名<input value={model} onChange={event => setModel(event.target.value)}
          autoComplete="off" spellCheck={false} required /></label>
        <label>API 密钥<input type="password" autoComplete="off" spellCheck={false}
          value={key} placeholder={configured ? "已设置，修改配置时请重新输入" : ""}
          onChange={event => setKey(event.target.value)} required /></label>
        <div className="inline-tools">
          <button type="submit" disabled={!baseUrl.trim() || !model.trim() || !key.trim()}>保存云端配置</button>
          {configured && <button type="button" onClick={() => void update(true)}>清除配置</button>}
        </div>
      </fieldset>
    </form>
    {message && <p role="status">{message}</p>}
  </details>;
}
