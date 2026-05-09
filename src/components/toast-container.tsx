import { useToast } from '@/lib/toast'
import { X, CheckCircle, AlertCircle, Info, AlertTriangle } from 'lucide-react'

export function ToastContainer() {
  const { toasts, dismiss } = useToast()

  return (
    <div className="fixed bottom-4 left-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
      {toasts.map((t) => {
        const bgColor =
          t.type === 'success' ? 'bg-emerald-500/10 border-emerald-500/30' :
          t.type === 'error' ? 'bg-red-500/10 border-red-500/30' :
          t.type === 'warning' ? 'bg-amber-500/10 border-amber-500/30' :
          'bg-blue-500/10 border-blue-500/30'

        const textColor =
          t.type === 'success' ? 'text-emerald-400' :
          t.type === 'error' ? 'text-red-400' :
          t.type === 'warning' ? 'text-amber-400' :
          'text-blue-400'

        const Icon =
          t.type === 'success' ? CheckCircle :
          t.type === 'error' ? AlertCircle :
          t.type === 'warning' ? AlertTriangle :
          Info

        return (
          <div
            key={t.id}
            className={`rounded-md border ${bgColor} px-3 py-2.5 pointer-events-auto animate-in fade-in slide-in-from-bottom-2 duration-200`}
          >
            <div className="flex items-start gap-2.5">
              <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${textColor}`} />
              <div className="flex-1 min-w-0">
                <p className={`text-xs font-medium ${textColor}`}>{t.title}</p>
                {t.message && (
                  <p className={`text-[10px] ${textColor}/70 mt-0.5`}>{t.message}</p>
                )}
              </div>
              <button
                onClick={() => dismiss(t.id)}
                className={`shrink-0 ${textColor}/50 hover:${textColor} transition-colors`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
