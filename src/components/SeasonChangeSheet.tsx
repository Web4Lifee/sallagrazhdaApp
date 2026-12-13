import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { AppText, Button, Chip, IconButton } from '@/components/ui';
import { colors, font, radius, shadow, space } from '@/constants/theme';
import { formatMoney } from '@/lib/format';
import { haptic, notify } from '@/lib/platform';
import { canBecomeCurrent, planSeasonRollback, type SeasonRollback } from '@/lib/season';
import type { Person, Ticket } from '@/lib/types';
import { reportError } from '@/lib/useBusy';
import { useSeasonInfo } from '@/store/seasons';
import { useStore } from '@/store/useStore';

/** How far back the card looks for seasons to offer (the rule rules out most of them anyway). */
const LOOK_BACK = 10;

/** People who will get a new unpaid yearly ticket for `target` after the change. */
function peopleWithoutTicket(
  people: Person[],
  tickets: Ticket[],
  dismissed: string[],
  target: number,
  plan: SeasonRollback,
): number {
  const deleted = new Set(plan.deleteIds);
  const moved = new Set(plan.moveIds);
  const covered = new Set(
    tickets
      .filter((t) => t.kind === 'annual' && !deleted.has(t.id) && (t.season === target || moved.has(t.id)))
      .map((t) => t.personId),
  );
  for (const key of dismissed) {
    const i = key.lastIndexOf(':');
    if (Number(key.slice(i + 1)) >= target) covered.add(key.slice(0, i));
  }
  return people.filter((p) => !covered.has(p.id)).length;
}

/** The "Ndrysho sezonin aktual" card: pick a season, read what will happen, confirm. */
export function SeasonChangeSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const seasons = useStore((s) => s.seasons);
  const tickets = useStore((s) => s.tickets);
  const people = useStore((s) => s.people);
  const dismissed = useStore((s) => s.dismissedAnnual);
  const startMonth = useStore((s) => s.settings.seasonStartMonth);
  const fee = useStore((s) => s.settings.annualFee);
  const changeSeason = useStore((s) => s.changeSeason);
  const info = useSeasonInfo();
  const current = info.current;

  const [target, setTarget] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const choices = useMemo(() => {
    if (!current || !visible) return [];
    const now = new Date();
    const years: number[] = [];
    for (let y = current.year - LOOK_BACK; y <= current.year + 1; y++) {
      if (canBecomeCurrent(y, current.year, startMonth, now)) years.push(y);
    }
    return years;
  }, [current, startMonth, visible]);

  const effects = useMemo(() => {
    if (!current || target === null) return [];
    const to = info.label(target);
    const noPlan: SeasonRollback = { deleteIds: [], moveIds: [], asPaymentIds: [] };

    if (target > current.year) {
      const created = peopleWithoutTicket(people, tickets, dismissed, target, noPlan);
      return [
        `Sezoni ${info.label(current.year)} mbyllet dhe fillon ${to}.`,
        created === 1
          ? `1 person merr një fletëpagesë të papaguar (${formatMoney(fee)}).`
          : `${created} persona marrin një fletëpagesë të papaguar (${formatMoney(fee)}).`,
      ];
    }

    const plan = planSeasonRollback(tickets, target);
    const undone = seasons.filter((s) => s.year > target).map((s) => info.label(s.year));
    const moved = plan.moveIds.length + plan.asPaymentIds.length;
    const asPayment = plan.asPaymentIds.length;
    const deleted = plan.deleteIds.length;
    const created = peopleWithoutTicket(people, tickets, dismissed, target, plan);
    const lines = [undone.length === 1 ? `Sezoni ${undone[0]} hiqet.` : `Sezonet ${undone.join(', ')} hiqen.`];
    if (moved) lines.push(moved === 1 ? `1 pagesë kalon te sezoni ${to}.` : `${moved} pagesa kalojnë te sezoni ${to}.`);
    if (asPayment) {
      lines.push(
        asPayment === 1
          ? `1 prej tyre ruhet si pagesë shtesë, sepse personi e ka paguar tashmë tarifën vjetore të ${to}.`
          : `${asPayment} prej tyre ruhen si pagesa shtesë, sepse personat e kanë paguar tashmë tarifën vjetore të ${to}.`,
      );
    }
    if (deleted) {
      lines.push(
        deleted === 1
          ? '1 fletëpagesë vjetore e papaguar fshihet.'
          : `${deleted} fletëpagesa vjetore të papaguara fshihen.`,
      );
    }
    if (created) {
      lines.push(
        created === 1
          ? `1 person merr një fletëpagesë të papaguar (${formatMoney(fee)}) për ${to}.`
          : `${created} persona marrin një fletëpagesë të papaguar (${formatMoney(fee)}) për ${to}.`,
      );
    }
    lines.push('Asnjë pagesë e bërë nuk humbet.');
    return lines;
  }, [current, target, info, people, tickets, dismissed, seasons, fee]);

  const close = () => {
    if (busy) return;
    setTarget(null);
    onClose();
  };

  const confirmChange = async () => {
    if (!current || target === null) return;
    const label = info.label(target);
    setBusy(true);
    try {
      await changeSeason(target, current.year);
      haptic.success();
      setTarget(null);
      onClose();
      notify(`Sezoni aktual tani është ${label}`);
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };

  if (!current) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View style={[styles.overlay, { paddingBottom: insets.bottom + space.lg, paddingTop: insets.top + space.lg }]}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Mbyll" onPress={close} />
        <View style={styles.card}>
          <ScrollView contentContainerStyle={styles.cardContent} showsVerticalScrollIndicator={false}>
            <View style={styles.header}>
              <View style={styles.headerIcon}>
                <Icon name="calendar" size={22} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <AppText variant="heading">Ndrysho sezonin aktual</AppText>
                <AppText variant="caption">
                  Tani: <Text style={styles.b}>{info.label(current.year)}</Text>
                </AppText>
              </View>
              <IconButton icon="close" label="Mbyll" size={36} background={colors.surfaceMuted} onPress={close} />
            </View>

            {choices.length ? (
              <View style={{ gap: space.sm }}>
                <AppText variant="caption">Cili sezon të jetë aktual?</AppText>
                <View style={styles.chips}>
                  {choices.map((y) => (
                    <Chip
                      key={y}
                      label={`${info.label(y)}${y > current.year ? ' (i radhës)' : ''}`}
                      selected={y === target}
                      onPress={() => setTarget(y)}
                    />
                  ))}
                </View>
              </View>
            ) : (
              <AppText variant="caption">
                Tani nuk ka sezon tjetër që mund të bëhet aktual: sezoni i mëparshëm ka mbaruar sipas kalendarit.
              </AppText>
            )}

            {target !== null ? (
              <View style={styles.warning}>
                <Icon name="alert" size={20} color={colors.warning} />
                <View style={{ flex: 1, gap: 6 }}>
                  <AppText variant="bodyStrong">
                    Jeni duke e ndryshuar sezonin aktual nga {info.label(current.year)} në {info.label(target)}.
                  </AppText>
                  {effects.map((line) => (
                    <AppText key={line} variant="caption" color={colors.text}>
                      • {line}
                    </AppText>
                  ))}
                </View>
              </View>
            ) : null}

            <View style={styles.buttons}>
              <Button label="Anulo" variant="secondary" onPress={close} disabled={busy} />
              <Button
                label="Ndrysho sezonin"
                icon="check"
                onPress={confirmChange}
                disabled={target === null}
                loading={busy}
                style={{ flex: 1 }}
              />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: space.lg,
    backgroundColor: colors.overlay,
  },
  card: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '100%',
    alignSelf: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    ...shadow.floating,
  },
  cardContent: { padding: space.xl, gap: space.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  headerIcon: {
    width: 46,
    height: 46,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  b: { fontWeight: font.bold, color: colors.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  warning: {
    flexDirection: 'row',
    gap: space.sm,
    backgroundColor: colors.warningSoft,
    padding: space.md,
    borderRadius: radius.md,
  },
  buttons: { flexDirection: 'row', gap: space.sm },
});
