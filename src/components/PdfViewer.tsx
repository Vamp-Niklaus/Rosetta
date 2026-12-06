import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Download, X } from "lucide-react";

interface PdfViewerProps {
  url: string | null;
  title: string;
  onClose: () => void;
}

export function PdfViewer({ url, title, onClose }: PdfViewerProps) {
  if (!url) return null;

  const isPdf = url.toLowerCase().endsWith(".pdf") || url.includes("/pdf");
  const isImage = /\.(png|jpg|jpeg|gif|webp|svg)$/i.test(url);

  return (
    <Dialog open={!!url} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl h-[90vh] flex flex-col p-0">
        <DialogHeader className="flex-row items-center justify-between p-4 pb-3 border-b border-border">
          <DialogTitle className="text-base truncate">{title}</DialogTitle>
          <div className="flex items-center gap-2">
            <a
              href={url}
              download={title}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-secondary"
            >
              <Download className="size-3.5" /> Download
            </a>
            <button
              id="pdf-viewer-close"
              onClick={onClose}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="size-5" />
            </button>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-hidden">
          {isImage ? (
            <div className="flex h-full items-center justify-center overflow-auto p-4 bg-card">
              <img
                src={url}
                alt={title}
                className="max-h-full max-w-full rounded-lg object-contain shadow-xl"
              />
            </div>
          ) : isPdf ? (
            <embed
              src={`${url}#toolbar=1&navpanes=1`}
              type="application/pdf"
              className="h-full w-full"
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-4 text-muted-foreground">
              <p className="text-sm">Preview not available for this file type.</p>
              <a
                href={url}
                download={title}
                className="flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground hover:bg-primary/90"
              >
                <Download className="size-4" /> Download File
              </a>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
