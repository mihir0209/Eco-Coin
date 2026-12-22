import { Leaf } from "lucide-react"

export function Brand() {
  return (
    <div className="inline-flex items-center gap-2.5 font-serif text-2xl font-bold text-primary max-[360px]:gap-2 max-[360px]:text-xl">
      <span className="rounded-lg bg-primary p-2 text-primary-foreground"><Leaf aria-hidden className="size-5" /></span>
      Eco-Coin
    </div>
  )
}
