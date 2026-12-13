import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Keyboard, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/Icon';
import { PersonRow } from '@/components/Rows';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SearchBar } from '@/components/SearchBar';
import { AppText, Avatar, Button, Card, Chip, IconButton } from '@/components/ui';
import { colors, radius, space } from '@/constants/theme';
import { filterTickets, peopleCsv, ticketsCsv, type TicketFilter } from '@/lib/csv';
import { formalName, formatDateTime, formatMoney } from '@/lib/format';
import { haptic, notify } from '@/lib/platform';
import { saveCsvFile } from '@/lib/saveFile';
import { searchPeople } from '@/lib/search';
import type { Ticket } from '@/lib/types';
import { useDebounced } from '@/lib/useDebounced';
import { useSeasonInfo } from '@/store/seasons';
import { knownSeasons } from '@/store/selectors';
import { useStore } from '@/store/useStore';

function totals(list: Ticket[]) {
  let paid = 0;
  let unpaid = 0;
  for (const t of list) {
    if (t.status === 'paid') paid += t.amount;
    else unpaid += t.amount;
  }
  return { paid, unpaid };
}

const count = (n: number) => (n === 1 ? '1 fletëpagesë' : `${n} fletëpagesa`);

export default function ExportScreen() {
  const insets = useSafeAreaInsets();
  const people = useStore((s) => s.people);
  const tickets = useStore((s) => s.tickets);
  const syncedAt = useStore((s) => s.syncedAt);
  const info = useSeasonInfo();

  // Fetch the latest data in the background; the buttons use what is already on the phone.
  useEffect(() => {
    useStore.getState().sync().catch(() => {});
  }, []);

  const [filter, setFilter] = useState<TicketFilter>({});
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query, 250);
  const update = (patch: Partial<TicketFilter>) => setFilter((f) => ({ ...f, ...patch }));

  const all = useMemo(() => totals(tickets), [tickets]);
  const filtered = useMemo(() => filterTickets(tickets, filter), [tickets, filter]);
  const filteredTotals = useMemo(() => totals(filtered), [filtered]);
  const seasons = useMemo(() => knownSeasons(tickets, info.active), [tickets, info.active]);
  const matches = useMemo(() => (debounced.trim() ? searchPeople(people, debounced, 5) : []), [people, debounced]);
  const person = filter.personId ? people.find((p) => p.id === filter.personId) : undefined;

  // Runs straight from the tap: on iPhone the share sheet only opens while the tap is fresh.
  const save = ({ fileName, content }: { fileName: string; content: string }) => {
    saveCsvFile(fileName, content).then(
      () => haptic.success(),
      (e: unknown) => notify('Shkarkimi dështoi', e instanceof Error ? e.message : undefined),
    );
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Shkarko të dhënat" subtitle="Personat dhe pagesat në CSV" />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxl }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <ExportCard
          icon="people"
          title="Personat e regjistruar"
          text={`${people.length === 1 ? '1 person' : `${people.length} persona`} · emrat, tarifa ${info.label(info.active)}, sa kanë paguar dhe sa u ka mbetur`}>
          <Button
            label="Shkarko personat"
            icon="download"
            disabled={!people.length}
            onPress={() => save(peopleCsv(people, tickets, info.active, info.label(info.active)))}
          />
        </ExportCard>

        <ExportCard
          icon="receipt"
          title="Të gjitha pagesat"
          text={`${count(tickets.length)} nga të gjitha sezonet · ${formatMoney(all.paid)} të paguara · ${formatMoney(all.unpaid)} pa paguar`}>
          <Button
            label="Shkarko të gjitha pagesat"
            icon="download"
            disabled={!tickets.length}
            onPress={() => save(ticketsCsv(tickets, people, info.label))}
          />
        </ExportCard>

        <ExportCard icon="search" title="Pagesat me filtër" text="P.sh. të gjitha pagesat e një personi, ose vetëm të papaguarat e një sezoni.">
          <FilterGroup label="Personi">
            {person ? (
              <View style={styles.person}>
                <Avatar person={person} size={40} />
                <View style={{ flex: 1 }}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    {formalName(person)}
                  </AppText>
                  <AppText variant="caption">Vetëm pagesat e këtij personi</AppText>
                </View>
                <IconButton
                  icon="close"
                  label="Hiq personin"
                  size={36}
                  background={colors.surface}
                  onPress={() => update({ personId: undefined })}
                />
              </View>
            ) : (
              <>
                <SearchBar
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Të gjithë · kërkoni një person"
                  pending={query.trim() !== debounced.trim()}
                />
                {matches.map((p) => (
                  <PersonRow
                    key={p.id}
                    person={p}
                    onPress={() => {
                      Keyboard.dismiss();
                      setQuery('');
                      update({ personId: p.id });
                    }}
                  />
                ))}
                {debounced.trim() && !matches.length ? <AppText variant="caption">Nuk u gjet askush.</AppText> : null}
              </>
            )}
          </FilterGroup>

          <FilterGroup label="Sezoni">
            <View style={styles.chips}>
              <Chip label="Të gjitha" selected={filter.season === undefined} onPress={() => update({ season: undefined })} />
              {seasons.map((y) => (
                <Chip key={y} label={info.label(y)} selected={filter.season === y} onPress={() => update({ season: y })} />
              ))}
            </View>
          </FilterGroup>

          <FilterGroup label="Statusi">
            <View style={styles.chips}>
              <Chip label="Të gjitha" selected={filter.status === undefined} onPress={() => update({ status: undefined })} />
              <Chip label="Paguar" selected={filter.status === 'paid'} onPress={() => update({ status: 'paid' })} />
              <Chip label="Pa paguar" selected={filter.status === 'unpaid'} onPress={() => update({ status: 'unpaid' })} />
            </View>
          </FilterGroup>

          <FilterGroup label="Lloji">
            <View style={styles.chips}>
              <Chip label="Të gjitha" selected={filter.kind === undefined} onPress={() => update({ kind: undefined })} />
              <Chip label="Tarifa vjetore" selected={filter.kind === 'annual'} onPress={() => update({ kind: 'annual' })} />
              <Chip label="Pagesë shtesë" selected={filter.kind === 'payment'} onPress={() => update({ kind: 'payment' })} />
            </View>
          </FilterGroup>

          <View style={styles.summary}>
            <Icon name="info" size={18} color={colors.primary} />
            <AppText variant="caption" color={colors.text} style={{ flex: 1 }}>
              {filtered.length
                ? `${count(filtered.length)} · ${formatMoney(filteredTotals.paid)} të paguara · ${formatMoney(filteredTotals.unpaid)} pa paguar`
                : 'Asnjë fletëpagesë nuk përputhet me filtrat.'}
            </AppText>
          </View>

          <Button
            label="Shkarko pagesat e filtruara"
            icon="download"
            disabled={!filtered.length}
            onPress={() => save(ticketsCsv(filtered, people, info.label, filter))}
          />
        </ExportCard>

        <AppText variant="caption" style={{ textAlign: 'center' }}>
          {syncedAt ? `Të dhënat nga serveri, përditësuar më ${formatDateTime(syncedAt)}.` : 'Të dhënat ende pa u sinkronizuar.'}
        </AppText>
      </ScrollView>
    </View>
  );
}

function ExportCard({ icon, title, text, children }: { icon: IconName; title: string; text: string; children: ReactNode }) {
  return (
    <Card style={{ gap: space.md }}>
      <View style={styles.cardHeader}>
        <View style={styles.cardIcon}>
          <Icon name={icon} size={22} color={colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <AppText variant="heading">{title}</AppText>
          <AppText variant="caption">{text}</AppText>
        </View>
      </View>
      {children}
    </Card>
  );
}

function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: space.sm }}>
      <AppText variant="label">{label}</AppText>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: space.xl, gap: space.lg, width: '100%', maxWidth: 640, alignSelf: 'center' },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  cardIcon: {
    width: 46,
    height: 46,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: space.sm,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  summary: { flexDirection: 'row', gap: space.sm, backgroundColor: colors.primarySoft, padding: space.md, borderRadius: radius.md },
});
