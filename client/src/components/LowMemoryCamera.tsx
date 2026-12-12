import { useEffect, useRef, useState } from "react";

export function boundedCaptureSize(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error("Câmera ainda não está pronta.");
  const scale = Math.min(1, 960 / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Captura um único quadro pequeno, sem abrir o aplicativo de câmera nem carregar a foto original em memória. */
export function LowMemoryCamera({ onPhoto, disabled = false }: { onPhoto: (file: File) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const capturing = useRef(false);

  function release() {
    generation.current++;
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }

  useEffect(() => {
    if (!open || disabled) return;
    const request = ++generation.current;
    setReady(false);
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Câmera leve indisponível neste navegador. Use a opção de câmera do aparelho ou abra no Chrome/Safari.");
      return;
    }
    navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: "user" }, width: { ideal: 960, max: 1280 }, height: { ideal: 720, max: 1280 }, frameRate: { ideal: 15, max: 24 } },
    }).then(async media => {
      if (generation.current !== request || !video.current) {
        media.getTracks().forEach(track => track.stop());
        return;
      }
      stream.current = media;
      video.current.srcObject = media;
      try { await video.current.play(); } catch {
        if (generation.current === request) {
          release();
          setError("Não foi possível iniciar a câmera. Tente a câmera do aparelho.");
        }
      }
    }).catch(() => {
      if (generation.current === request) setError("Permita o acesso à câmera ou use a câmera do aparelho.");
    });
    return () => { release(); };
  }, [open, disabled]);

  async function capture() {
    const source = video.current;
    if (!source || disabled || !ready || capturing.current) return;
    capturing.current = true;
    const request = generation.current;
    setBusy(true);
    const canvas = document.createElement("canvas");
    try {
      const size = boundedCaptureSize(source.videoWidth, source.videoHeight);
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) throw new Error("Não foi possível preparar a foto.");
      ctx.drawImage(source, 0, 0, size.width, size.height);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(value => value && value.size ? resolve(value) : reject(new Error("Não foi possível salvar a foto.")), "image/jpeg", 0.82);
      });
      if (generation.current !== request) return;
      release();
      setOpen(false);
      setReady(false);
      onPhoto(new File([blob], "foto-perfil.jpg", { type: "image/jpeg" }));
    } catch (err) {
      if (generation.current === request) setError(err instanceof Error ? err.message : "Não foi possível capturar. Tente novamente.");
    } finally {
      canvas.width = canvas.height = 0;
      capturing.current = false;
      setBusy(false);
    }
  }

  if (!open || disabled) return <button type="button" disabled={disabled} onClick={() => setOpen(true)} className="w-full rounded-xl border border-emerald-500/50 bg-emerald-600/20 px-4 py-3 text-sm font-bold text-emerald-200 disabled:opacity-50">Tirar foto leve (recomendado)</button>;
  return <div className="w-full space-y-2 rounded-xl border border-emerald-500/40 bg-black/60 p-3 text-center text-white">
    {!error && <video ref={video} autoPlay muted playsInline onCanPlay={() => setReady(true)} className="mx-auto max-h-60 w-full rounded-lg object-contain" />}
    {error ? <p role="alert" className="text-sm text-red-200">{error}</p> : <p className="text-xs text-white/80">{ready ? "Enquadre seu rosto e tire a foto." : "Aguarde a permissão da câmera."}</p>}
    <div className="flex gap-2">
      <button type="button" disabled={!ready || busy || !!error} onClick={capture} className="flex-1 rounded-lg bg-emerald-600 px-3 py-3 font-bold disabled:opacity-40">Bater foto</button>
      <button type="button" onClick={() => { release(); setOpen(false); setReady(false); setError(""); }} className="rounded-lg border border-white/30 px-3 py-3">Fechar</button>
    </div>
  </div>;
}
