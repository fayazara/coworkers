import { Switch } from "@cloudflare/kumo/components/switch"
import { Group, Row, SectionHeader } from "@/components/group"
import { setStillRobots, useStillRobots } from "@/lib/robot-motion"

export function AppearanceSettings() {
  const still = useStillRobots()
  return (
    <div className="space-y-8">
      <SectionHeader
        title="Appearance"
        description="How Coworkers looks on this device."
      />
      <Group
        title="Robot heads"
        hint="Still heads face forward and stop moving. Their screens still show what each bot is doing, and the app does less work."
      >
        <Row
          label="Animate robot heads"
          detail={still ? "Off: heads stay still" : "On: heads look around and react"}
        >
          <Switch
            aria-label="Animate robot heads"
            checked={!still}
            onCheckedChange={(on) => setStillRobots(!on)}
          />
        </Row>
      </Group>
    </div>
  )
}
