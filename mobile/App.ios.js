import React, {useEffect, useState} from "react";
import {ActivityIndicator, Pressable, SafeAreaView, StyleSheet, Text, TextInput, View} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {WebView} from "react-native-webview";
import {palette} from "./palette";

const localServer = "http://192.168.0.43:8123";
const storageKey = "ehome-link-origin";

function linkOrigin(input) {
  const match = input.trim().match(/^https:\/\/([a-z0-9-]+\.ui\.nabu\.casa)(?:\/(?:ehome\/?)?)?$/i);
  return match ? "https://" + match[1].toLowerCase() : null;
}

export default function App() {
  const [server, setServer] = useState(null);
  const [editing, setEditing] = useState(false);
  const [address, setAddress] = useState("");
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const panel = {uri: server + "/ehome"};

  useEffect(() => {
    AsyncStorage.getItem(storageKey)
      .then(value => setServer(linkOrigin(value || "") || localServer))
      .catch(() => setServer(localServer));
  }, []);

  async function save() {
    const origin = address.trim() ? linkOrigin(address) : localServer;
    if (!origin) {
      setFormError("Paste the HTTPS remote address ending in .ui.nabu.casa.");
      return;
    }
    setSaving(true);
    try {
      if (origin === localServer) await AsyncStorage.removeItem(storageKey);
      else await AsyncStorage.setItem(storageKey, origin);
      setServer(origin);
      setEditing(false);
      retry();
    } catch {
      setFormError("Could not save the connection on this iPhone. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const retry = () => {
    setError("");
    setAttempt(value => value + 1);
  };

  return (
    <SafeAreaView style={styles.screen}>
      {server && !editing && <Pressable accessibilityRole="button" style={styles.connection}
        onPress={() => {
          setAddress(server === localServer ? "" : server);
          setFormError("");
          setEditing(true);
        }}>
        <Text style={styles.body}>Connection settings</Text>
      </Pressable>}
      {!server ? <ActivityIndicator color={palette.terracotta}/> : editing ? (
        <View style={styles.message}>
          <Text style={styles.heading}>Home Assistant connection</Text>
          <Text style={styles.body}>Enter your Home Assistant Link address for Wi-Fi and cellular. Leave it blank to use home Wi-Fi only.</Text>
          <TextInput accessibilityLabel="Home Assistant Link address" autoCapitalize="none" autoCorrect={false}
            keyboardType="url" placeholder="https://…ui.nabu.casa" placeholderTextColor={palette.muted}
            style={styles.input} value={address} onChangeText={setAddress} editable={!saving}/>
          {formError ? <Text accessibilityRole="alert" style={styles.body}>{formError}</Text> : null}
          <Pressable accessibilityRole="button" disabled={saving} onPress={save} style={styles.button}>
            <Text style={styles.buttonText}>Save connection</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={saving} onPress={() => setEditing(false)} style={styles.connection}>
            <Text style={styles.body}>Cancel</Text>
          </Pressable>
        </View>
      ) : error ? (
        <View style={styles.message}>
          <Text style={styles.heading}>Home Assistant is unavailable</Text>
          <Text style={styles.body}>{server === localServer ? "Connect to home Wi-Fi or enter your remote address in Connection settings." : "Check your internet connection and Home Assistant Link remote access."}</Text>
          <Text selectable style={styles.body}>{server}</Text>
          <Text style={styles.body}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={retry} style={styles.button}>
            <Text style={styles.buttonText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <WebView key={attempt} source={panel} style={styles.screen}
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={({url}) =>
            url === "about:blank" || url === server || url.startsWith(server + "/")}
          onOpenWindow={() => {}}
          startInLoadingState
          renderLoading={() => <View style={styles.loading}><ActivityIndicator color={palette.terracotta} /></View>}
          onError={({nativeEvent}) => setError(nativeEvent.description || "Connection failed.")}
          onHttpError={({nativeEvent}) => {
            if (nativeEvent.url === panel.uri) setError("The panel returned HTTP " + nativeEvent.statusCode + ".");
          }}
          onContentProcessDidTerminate={retry}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.charcoal},
  input: {color: palette.limestone, borderWidth: 1, borderColor: palette.muted, borderRadius: 8, padding: 12},
  connection: {alignSelf: "flex-end", paddingHorizontal: 16, minHeight: 44, justifyContent: "center"},
  loading: {...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", backgroundColor: palette.charcoal},
  message: {flex: 1, justifyContent: "center", padding: 24, gap: 12},
  heading: {fontSize: 24, fontWeight: "700", color: palette.limestone},
  body: {fontSize: 15, lineHeight: 21, color: palette.muted},
  button: {alignSelf: "flex-start", backgroundColor: palette.terracotta, borderRadius: 9, paddingHorizontal: 18, paddingVertical: 12},
  buttonText: {fontWeight: "600", color: palette.charcoal},
});
