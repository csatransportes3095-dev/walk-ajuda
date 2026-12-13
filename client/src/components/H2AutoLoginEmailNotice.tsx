import React from "react";
import "./h2AutoLoginGamer.css";

/** The approved gamer notice is shared by the real login and its ADM preview. */
export function H2AutoLoginEmailNotice({ message, emailOnly = false }: { message: string; emailOnly?: boolean }) {
  return (
    <div className="h2g-rgb" role="status" data-testid="h2-auto-login-email-notice">
      <div className="h2g-notice">
        <div className="h2g-scan" aria-hidden="true" />
        <div className="h2g-signal"><i aria-hidden="true" /> {emailOnly ? "CANAL DE E-MAIL ATIVO" : "CANAL ALTERNATIVO ATIVO"}</div>
        <div className="h2g-mail" aria-hidden="true">
          <svg width="58" height="58" viewBox="0 0 64 64" fill="none">
            <rect x="6" y="14" width="52" height="36" rx="6" stroke="#00f6ff" strokeWidth="3" />
            <path d="M8 17L32 35L56 17" stroke="#00f6ff" strokeWidth="3" strokeLinejoin="round" />
            <circle cx="52" cy="48" r="11" fill="#acff00" stroke="#101226" strokeWidth="3" />
            <path d="M47 48L51 52L57 44" stroke="#122000" strokeWidth="2.5" />
          </svg>
        </div>
        <div className="h2g-question">{emailOnly ? <>RECEBA SEU CÓDIGO<br />POR E-MAIL</> : <>NÃO RECEBEU<br />NO WHATSAPP?</>}</div>
        <div className="h2g-beam" aria-hidden="true" />
        <div className="h2g-headline">CONFIRA<br />SEU E-MAIL!</div>
        <div className="h2g-description">{emailOnly ? "CONFIRA O E-MAIL\nCADASTRADO PARA\nRECEBER SEU CÓDIGO." : message}</div>
        <div className="h2g-spam">⚠ VERIFIQUE TAMBÉM<br />A PASTA DE SPAM</div>
      </div>
    </div>
  );
}
