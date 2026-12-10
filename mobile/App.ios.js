import React, {useState} from "react";
import {ActivityIndicator, Pressable, SafeAreaView, StyleSheet, Text, View} from "react-native";
import {WebView} from "react-native-webview";
import {palette} from "./palette";

const server = (process.env.EXPO_PUBLIC_EHOME_LINK_URL || "http://192.168.0.43:8123").replace(/\/+$/, "");
const panel = {uri: server + "/ehome"};

export default function App() {
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const retry = () => {
    setError("");
    setAttempt(value => value + 1);
  };

  return (
    <SafeAreaView style={styles.screen}>
      {error ? (
        <View style={styles.message}>
          <Text style={styles.heading}>Home Assistant is unavailable</Text>
          <Text style={styles.body}>Check your network connection and Home Assistant availability.</Text>
          <Text selectable style={styles.body}>{server}</Text>
          <Text style={styles.body}>{error}</Text>
          <Pressable accessibilityRole="button" onPress={retry} style={styles.button}>
            <Text style={styles.buttonText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <WebView key={attempt} source={panel} style={styles.screen}
          bounces={false}
          containerStyle={styles.screen}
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
  loading: {...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", backgroundColor: palette.charcoal},
  message: {flex: 1, justifyContent: "center", padding: 24, gap: 12},
  heading: {fontSize: 24, fontWeight: "700", color: palette.limestone},
  body: {fontSize: 15, lineHeight: 21, color: palette.muted},
  button: {alignSelf: "flex-start", backgroundColor: palette.terracotta, borderRadius: 9, paddingHorizontal: 18, paddingVertical: 12},
  buttonText: {fontWeight: "600", color: palette.charcoal},
});
