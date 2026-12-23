import { useEffect, useState, useRef } from "react";
import {
  Alert,
  View,
  Text,
  Pressable,
  TextInput,
  ScrollView,
  StyleSheet,
  Image,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  type TextInputProps,
} from "react-native";
import {
  useFonts,
  SourceSans3_400Regular,
  SourceSans3_600SemiBold,
} from "@expo-google-fonts/source-sans-3";
import { randomUUID } from "expo-crypto";
import * as Camera from "expo-image-picker";
import * as Files from "expo-file-system/legacy";
import { decimal, q } from "@rc/core";
import {
  authenticate,
  cached,
  logout,
  persist,
  records,
  refresh,
  restore,
  sync,
  type Account,
} from "./storage";
import { ready, type Draft, type Order } from "./outbox";
const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: "#F4F6F5",
    paddingTop: Platform.OS === "ios" ? 60 : 40,
  },
  body: { padding: 16, gap: 12, paddingBottom: 72 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  card: {
    backgroundColor: "white",
    padding: 16,
    borderWidth: 1,
    borderColor: "#D3DBD7",
    borderRadius: 4,
    gap: 12,
  },
  title: {
    fontFamily: "SourceSans3_600SemiBold",
    fontSize: 23,
    color: "#14201C",
  },
  text: {
    fontFamily: "SourceSans3_400Regular",
    fontSize: 16,
    color: "#14201C",
    fontVariant: ["tabular-nums"],
  },
  input: {
    borderColor: "#889992",
    backgroundColor: "white",
    borderWidth: 1,
    borderRadius: 4,
    padding: 12,
    minHeight: 52,
  },
  button: {
    minHeight: 52,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#0F5C4A",
    borderRadius: 4,
    padding: 12,
  },
  white: { backgroundColor: "white", borderWidth: 1, borderColor: "#0F5C4A" },
});
function Button({
  label,
  press,
  disabled,
  light,
}: {
  label: string;
  press: () => void;
  disabled?: boolean;
  light?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={press}
      style={({ pressed }) => [
        styles.button,
        light && styles.white,
        { opacity: disabled ? 0.48 : pressed ? 0.8 : 1 },
      ]}
    >
      <Text
        style={[
          styles.text,
          {
            fontFamily: "SourceSans3_600SemiBold",
            color: light ? "#0F5C4A" : "white",
          },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}
function Input({ label, ...p }: TextInputProps & { label: string }) {
  return (
    <View style={{ flex: 1, minWidth: 96, gap: 4 }}>
      <Text style={styles.text}>{label}</Text>
      <TextInput
        autoCapitalize="none"
        accessibilityLabel={label}
        style={[styles.text, styles.input]}
        {...p}
      />
    </View>
  );
}
export default function App() {
  const [fonts, fontError] = useFonts({
    SourceSans3_400Regular,
    SourceSans3_600SemiBold,
  });
  const [account, setAccount] = useState<Account>(),
    [org, setOrg] = useState(""),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState("");
  const [orders, setOrders] = useState<Order[]>([]),
    [drafts, setDrafts] = useState<Draft[]>([]),
    [draft, edit] = useState<Draft>(),
    [search, setSearch] = useState("");
  const [screen, go] = useState<"orders" | "receive" | "review" | "sync">(
    "orders",
  );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(true);
  const running = useRef(false);
  async function task(run: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await run();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  function save(d: Draft) {
    if (!account) return;
    try {
      persist(account, d);
      edit(d);
      setDrafts(records(account));
    } catch {
      setError("Could not save on this device. Check free space.");
    }
  }
  async function syncAll(a: Account, retry = true) {
    const update = () => setDrafts(records(a));
    for (const d of records(a))
      if (retry || d.state !== "failed") await sync(a, d, update);
    try {
      setOrders(await refresh(a));
    } catch (e) {
      setError(
        (e as { status?: number }).status === 401
          ? "Session expired. Sign in again."
          : "Offline. Using saved orders. Retry from Sync.",
      );
    }
  }
  async function start(a: Account) {
    setAccount(a);
    setOrders(cached(a));
    setDrafts(records(a));
    go("orders");
    await syncAll(a);
  }
  useEffect(() => {
    void task(async () => {
      const old = await restore();
      if (old) {
        try {
          await start(await authenticate("rotate", old));
        } catch (e) {
          if ((e as { status?: number }).status === 401) {
            await logout(old);
            setError("Session expired. Sign in again.");
          } else await start(old);
        }
      }
    });
  }, []);
  useEffect(() => {
    if (!account) return;
    const id = setInterval(() => {
      if (
        records(account).some((d) =>
          ["pending", "syncing", "failed"].includes(d.state),
        )
      )
        void task(() => syncAll(account));
    }, 60000);
    return () => clearInterval(id);
  }, [account]);
  function signOut() {
    if (!account) return;
    const exit = () =>
      void task(async () => {
        await logout(account);
        setAccount(undefined);
        edit(undefined);
        setOrders([]);
        setDrafts([]);
        setSearch("");
        setPassword("");
      });
    if (drafts.some((d) => d.state !== "synced"))
      Alert.alert(
        "Unsent deliveries",
        "Drafts and photos stay on this device. Sign back into the same account to sync them.",
        [{ text: "Cancel" }, { text: "Sign out", onPress: exit }],
      );
    else exit();
  }
  function open(order: Order) {
    save(
      drafts.find((d) => d.order.id === order.id && d.state === "draft") ?? {
        clientId: randomUUID(),
        order,
        photos: [],
        state: "draft",
        lines: order.lines.map((l) => ({
          itemId: l.itemId,
          received: "",
          damaged: "0",
        })),
      },
    );
    go("receive");
  }
  async function photo() {
    if (!draft) return;
    if (!(await Camera.requestCameraPermissionsAsync()).granted)
      throw Error("Allow camera access to add a photo.");
    const result = await Camera.launchCameraAsync({
      mediaTypes: ["images"],
      quality: 0.55,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    if ((asset.fileSize ?? 0) > 8388608)
      throw Error("Photo exceeds 8 MB. Take another photo.");
    const name = randomUUID() + ".jpg";
    await Files.copyAsync({
      from: asset.uri,
      to: Files.documentDirectory + name,
    });
    save({ ...draft, photos: [...draft.photos, name] });
  }
  if (fontError) return <Text>Could not load typeface. Restart the app.</Text>;
  if (!fonts) return <ActivityIndicator style={{ flex: 1 }} />;
  const filtered = orders.filter((o) =>
    (o.supplier + " " + o.number).toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.screen}
    >
      <ScrollView
        key={screen}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.row, { justifyContent: "space-between" }]}>
          <Text style={styles.title}>ReceiveCheck</Text>
          {account && (
            <Button light disabled={busy} label="Sign out" press={signOut} />
          )}
        </View>
        {busy && <ActivityIndicator accessibilityLabel="Loading" />}
        {!!error && (
          <Text
            accessibilityRole="alert"
            style={[styles.text, { color: "#9C2A23" }]}
          >
            {error}
          </Text>
        )}
        {!account ? (
          <View style={styles.card}>
            <Text style={styles.title}>Receiver sign in</Text>
            <Input label="Company ID" value={org} onChangeText={setOrg} />
            <Input
              label="Email"
              keyboardType="email-address"
              value={email}
              onChangeText={setEmail}
            />
            <Input
              label="Password"
              secureTextEntry
              value={password}
              onChangeText={setPassword}
            />
            <Button
              label="Sign in"
              disabled={busy || !email || !org || !password}
              press={() =>
                task(async () => {
                  const a = await authenticate("login", undefined, {
                    org,
                    email,
                    password,
                    mobile: true,
                  });
                  setPassword("");
                  await start(a);
                })
              }
            />
          </View>
        ) : (
          <>
            <Text style={styles.text}>
              {account.name}
              {account.orgId === "demo" ? " · Simulated data" : ""}
            </Text>
            <View style={styles.row}>
              <Button
                light={screen !== "orders"}
                label="Open deliveries"
                press={() => go("orders")}
              />
              <Button
                light={screen !== "sync"}
                label={
                  "Sync (" +
                  drafts.filter((d) => d.state !== "synced").length +
                  ")"
                }
                press={() => go("sync")}
              />
            </View>
            {screen === "orders" ? (
              <>
                <Input
                  label="Search by order or supplier"
                  value={search}
                  onChangeText={setSearch}
                />
                <Button
                  light
                  label="Refresh orders"
                  disabled={busy}
                  press={() => task(() => syncAll(account))}
                />
                {!busy && !filtered.length && (
                  <Text style={styles.text}>No open deliveries found.</Text>
                )}
                {filtered.map((o) => (
                  <View key={o.id} style={styles.card}>
                    <Text style={styles.title}>{o.supplier}</Text>
                    <Text style={styles.text}>
                      {o.number} · {o.lines.length} items
                    </Text>
                    <Button
                      label={
                        drafts.some(
                          (d) => d.order.id === o.id && d.state === "draft",
                        )
                          ? "Continue draft"
                          : "Receive items"
                      }
                      disabled={busy}
                      press={() => open(o)}
                    />
                  </View>
                ))}
              </>
            ) : screen === "sync" ? (
              <>
                <Text style={styles.title}>Sync status</Text>
                <Button
                  label="Sync and retry"
                  disabled={busy}
                  press={() => task(() => syncAll(account))}
                />
                {!drafts.length && (
                  <Text style={styles.text}>No saved deliveries.</Text>
                )}
                {drafts.map((d) => (
                  <View key={d.clientId} style={styles.card}>
                    <Text style={styles.text}>
                      {d.order.number} · {d.order.supplier}
                    </Text>
                    <Text style={styles.title}>{d.state}</Text>
                    {!!d.message && (
                      <Text style={styles.text}>{d.message}</Text>
                    )}
                    <Button
                      light
                      label={
                        d.state === "draft" ? "Edit draft" : "Review record"
                      }
                      press={() => {
                        edit(d);
                        go(d.state === "draft" ? "receive" : "review");
                      }}
                    />
                  </View>
                ))}
              </>
            ) : (
              draft && (
                <>
                  <Text style={styles.title}>
                    {screen === "receive" ? "Receive items" : "Review delivery"}
                  </Text>
                  <Text style={styles.text}>
                    {draft.order.number} · {draft.order.supplier}
                  </Text>
                  {draft.order.lines.map((l, j) => {
                    const line = draft.lines[j];
                    return (
                      <View key={l.itemId} style={styles.card}>
                        <Text style={styles.text}>
                          {l.name} · Ordered {l.quantity} {l.unit}
                        </Text>
                        {screen === "receive" ? (
                          <View style={styles.row}>
                            {(["received", "damaged"] as const).map((k) => (
                              <Input
                                key={k}
                                label={
                                  k === "received" ? "Received" : "Damaged"
                                }
                                keyboardType="decimal-pad"
                                value={line[k]}
                                onChangeText={(v) =>
                                  save({
                                    ...draft,
                                    lines: draft.lines.map((x, n) =>
                                      j === n
                                        ? { ...x, [k]: v.replace(",", ".") }
                                        : x,
                                    ),
                                  })
                                }
                              />
                            ))}
                          </View>
                        ) : (
                          <Text style={styles.text}>
                            Received {line.received} · Damaged {line.damaged} ·
                            Accepted{" "}
                            {decimal(q(line.received) - q(line.damaged))}{" "}
                            {l.unit}
                          </Text>
                        )}
                      </View>
                    );
                  })}
                  {draft.photos.map((name) => (
                    <View key={name}>
                      <Image
                        accessibilityLabel="Damage photo"
                        style={{ width: "100%", height: 180 }}
                        source={{ uri: Files.documentDirectory + name }}
                      />
                      {screen === "receive" && (
                        <Button
                          light
                          label="Remove photo"
                          press={() =>
                            save({
                              ...draft,
                              photos: draft.photos.filter((x) => x !== name),
                            })
                          }
                        />
                      )}
                    </View>
                  ))}
                  {screen === "receive" ? (
                    <>
                      <Button
                        light
                        label="Photograph damage"
                        disabled={busy || draft.photos.length >= 3}
                        press={() => task(photo)}
                      />
                      {!ready(draft) && (
                        <Text style={styles.text}>
                          Enter each quantity, including zero for missing items.
                          Damage cannot exceed received. At least one item must
                          arrive.
                        </Text>
                      )}
                      <Button
                        label="Review delivery"
                        disabled={busy || !ready(draft)}
                        press={() => go("review")}
                      />
                    </>
                  ) : draft.state === "draft" ? (
                    <>
                      <Button
                        light
                        label="Edit quantities"
                        press={() => go("receive")}
                      />
                      <Button
                        label="Submit delivery"
                        disabled={busy}
                        press={() =>
                          task(async () => {
                            const d: Draft = { ...draft, state: "pending" };
                            persist(account, d);
                            setDrafts(records(account));
                            go("sync");
                            await syncAll(account);
                          })
                        }
                      />
                    </>
                  ) : (
                    <Text style={styles.text}>
                      {draft.state} · {draft.message ?? "Saved on this device."}
                    </Text>
                  )}
                </>
              )
            )}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
