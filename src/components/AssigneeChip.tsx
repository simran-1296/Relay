import type { UserType } from '#/shared/values.ts'

// The letter is the only thing that differs between a person and an agent, anywhere in
// the interface. Extracted at the third use site so that claim is checkable in one file
// rather than repeated in three and true by coincidence.
export default function AssigneeChip({ userType }: { userType: UserType }) {
  return (
    <span className="rounded bg-neutral-200 px-1 font-mono text-xs">
      {userType === 'agent' ? 'A' : 'H'}
    </span>
  )
}
