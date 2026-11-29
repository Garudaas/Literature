import { useState } from 'react';
import { Link2, Share2 } from 'lucide-react';

export function ShareLinkButton({ label = 'Copy / Share Install Link' }: { label?: string }) {
  const [copied, setCopied] = useState(false);

  const getInstallUrl = () => `${window.location.origin}/?install=1`;

  const handleClick = async () => {
    const url = getInstallUrl();
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Literature', text: 'Play Literature with me!', url });
        return;
      } catch {
        // user dismissed the share sheet — fall through to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt('Copy this link:', url);
    }
  };

  return (
    <button
      onClick={handleClick}
      className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl font-bold text-xs bg-slate-800 hover:bg-slate-700 text-teal-300 border border-teal-500/40 transition"
    >
      {navigator.share ? <Share2 className="w-4 h-4" /> : <Link2 className="w-4 h-4" />}
      {copied ? 'Link Copied!' : label}
    </button>
  );
}
