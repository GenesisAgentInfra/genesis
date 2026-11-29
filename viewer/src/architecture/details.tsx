import { useLayoutEffect, useRef } from "react"
import { ModuleTile } from "@/architecture/nodes"
import {
  FloatingPanel,
  InspectorBody,
  InspectorCard,
} from "@/components/inspector"
import type { Strings } from "@/i18n"
import type { CodeModule } from "@/types"

export function ModuleDetails({
  module,
  t,
  narrow,
  leaving,
  onExited,
  close,
}: {
  module: CodeModule
  t: Strings
  narrow: boolean
  leaving?: boolean
  onExited?: () => void
  close: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [module.id])
  const fields = [
    [t.moduleResponsibility, module.responsibility],
    ...(module.input && module.outcome
      ? [
          [t.moduleInput, module.input],
          [t.moduleOutcome, module.outcome],
        ]
      : [[t.moduleInterface, module.interface]]),
  ]
  return (
    <FloatingPanel
      data-architecture-details
      aria-labelledby="module-details-title"
      narrow={narrow}
      leaving={leaving}
      onExited={onExited}
    >
      <InspectorCard
        title={module.name}
        titleId="module-details-title"
        headingRef={heading}
        icon={<ModuleTile small />}
        onClose={close}
        t={t}
      >
        <InspectorBody>
          <div className="min-w-0 space-y-xl">
            {fields.map(([label, value]) => (
              <section className="min-w-0 space-y-s" key={label}>
                <h3 className="text-body-m font-medium">{label}</h3>
                <p className="text-body-m [overflow-wrap:anywhere] whitespace-pre-line text-ink-2">
                  {value}
                </p>
              </section>
            ))}
          </div>
        </InspectorBody>
      </InspectorCard>
    </FloatingPanel>
  )
}
