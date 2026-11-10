// public/driver.js
import { db, auth } from "./firebase-config.js";
import {
  collection,
  addDoc,
  doc,
  setDoc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  Timestamp,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";

const institutionSelect = document.getElementById("institutionSelect");
const routeSelect = document.getElementById("routeSelect");
const directionSelect = document.getElementById("directionSelect");
const simulationCheckbox = document.getElementById("simulationCheckbox");
const startBtn = document.getElementById("startTripBtn");
const endBtn = document.getElementById("endTripBtn");
const signInBtn = document.getElementById("signInBtn");
const signOutBtn = document.getElementById("signOutBtn");
const userText = document.getElementById("userText");
const statusText = document.getElementById("statusText");
const stopProgressEl = document.getElementById("stopProgress");
const distanceTextEl = document.getElementById("distanceText");
const wakeLockTextEl = document.getElementById("wakeLockText");

let watchId = null;
let activeTripId = null;
let stops = [];
let currentStopIndex = 0;
let usingSimulation = false;
let wakeLock = null;

async function requestWakeLock() {
  if (!("wakeLock" in navigator)) {
    wakeLockTextEl.textContent =
      "Screen wake lock not supported on this browser — disable auto-lock manually on this device.";
    return;
  }
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLockTextEl.textContent = "Screen wake lock: active (this device won't auto-lock during the trip).";
    wakeLock.addEventListener("release", () => {
      wakeLock = null;
      if (activeTripId) {
        wakeLockTextEl.textContent = "Screen wake lock released — reopen/foreground this tab to reacquire it.";
      }
    });
  } catch (err) {
    console.error("Wake lock request failed:", err);
    wakeLockTextEl.textContent = `Screen wake lock failed: ${err.message}`;
  }
}

function releaseWakeLock() {
  if (wakeLock) {
    wakeLock.release();
    wakeLock = null;
  }
  wakeLockTextEl.textContent = "";
}

document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState === "visible" && activeTripId && !wakeLock) {
    await requestWakeLock();
  }
});

function isSimulationEnabled() {
  return simulationCheckbox?.checked;
}

function getCurrentInstitutionId() {
  return institutionSelect.value;
}

function getCurrentRouteId() {
  return routeSelect.value; // e.g. "Downingtown_STEM_Academy-259"
}

function getCurrentDirection() {
  return directionSelect?.value || "from_school";
}

async function loadStops(institutionId, routeId, direction) {
  const qStops = query(
    collection(db, "stops"),
    where("institutionId", "==", institutionId),
    where("routeId", "==", routeId),
    orderBy("sequence", "asc")
  );
  const snap = await getDocs(qStops);
  stops = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  if (direction === "to_school") {
    stops = [...stops].reverse();
  }
}

function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function renderStopProgress() {
  if (!stops.length) {
    stopProgressEl.innerHTML = "";
    return;
  }
  stopProgressEl.innerHTML = stops
    .map((s, i) => {
      const cls =
        i < currentStopIndex ? "passed" : i === currentStopIndex ? "current" : "";
      const mark = i < currentStopIndex ? "✓ " : "";
      return `<li class="${cls}">${mark}${s.sequence} – ${s.name}</li>`;
    })
    .join("");
}

function setUiForSignedIn(user) {
  userText.textContent = `Signed in as ${user.displayName || user.email}`;
  signInBtn.disabled = true;
  signOutBtn.disabled = false;
  startBtn.disabled = false;
  routeSelect.disabled = false;
  institutionSelect.disabled = false;
  directionSelect.disabled = false;
}

function setUiSignedOut() {
  userText.textContent = "Not signed in";
  signInBtn.disabled = false;
  signOutBtn.disabled = true;
  startBtn.disabled = true;
  endBtn.disabled = true;
  routeSelect.disabled = true;
  institutionSelect.disabled = true;
  directionSelect.disabled = true;
  statusText.textContent = "Status: sign in required";
  stopProgressEl.innerHTML = "";
  distanceTextEl.textContent = "";
  releaseWakeLock();
}

async function ensureUserRole(uid, role) {
  const userDocRef = doc(db, "users", uid);
  const userSnap = await getDoc(userDocRef);
  if (!userSnap.exists()) {
    await setDoc(userDocRef, {
      roles: { [role]: true },
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
    return;
  }
  const data = userSnap.data();
  if (!data.roles?.[role]) {
    await setDoc(userDocRef, {
      roles: { [role]: true },
      updatedAt: Timestamp.now(),
    }, { merge: true });
  }
}

function requireAuth() {
  if (!auth.currentUser) {
    throw new Error("You must sign in before using the driver interface.");
  }
  return auth.currentUser;
}

async function startTrip() {
  const user = requireAuth();
  await ensureUserRole(user.uid, "driver");

  const institutionId = getCurrentInstitutionId();
  const routeId = getCurrentRouteId();
  const direction = getCurrentDirection();

  await loadStops(institutionId, routeId, direction);

  if (stops.length === 0) {
    alert("No stops configured for this route.");
    return;
  }

  const routeNumber = 259; // or fetch from routes collection later
  const useSimulation = isSimulationEnabled();
  usingSimulation = useSimulation;

  const tripDoc = await addDoc(collection(db, "trips"), {
    institutionId,
    routeId,
    routeNumber,
    direction,
    status: "in_progress",
    startTime: Timestamp.now(),
    endTime: null,
    currentStopIndex: 0,
    useSimulation,
  });

  activeTripId = tripDoc.id;
  currentStopIndex = 0;
  renderStopProgress();
  distanceTextEl.textContent = "";

  await setDoc(doc(db, "currentTrip", routeId), {
    institutionId,
    routeId,
    tripId: activeTripId,
    direction,
    status: "in_progress",
    startTime: Timestamp.now(),
    useSimulation,
  });

  statusText.textContent = `Status: in progress (${direction === "from_school" ? "From School" : "To School"}) - ${useSimulation ? "Simulation" : "Live GPS"}`;
  startBtn.disabled = true;
  endBtn.disabled = false;

  beginTracking(institutionId, routeId);
}

function beginTracking(institutionId, routeId) {
  requestWakeLock();

  if (usingSimulation) {
    // Simulate location updates for debugging, resuming from the current stop
    let simIndex = currentStopIndex;
    watchId = setInterval(async () => {
      if (simIndex >= stops.length) {
        clearInterval(watchId);
        watchId = null;
        return;
      }
      const fakePos = {
        coords: {
          latitude: stops[simIndex].latitude + (Math.random() - 0.5) * 0.001, // slight jitter
          longitude: stops[simIndex].longitude + (Math.random() - 0.5) * 0.001,
        }
      };
      // Call the position handler
      await handlePosition(fakePos, institutionId, routeId);
      simIndex++;
    }, 60000); // Update every 60 seconds
  } else {
    if (!navigator.geolocation) {
      alert("Geolocation not supported.");
      return;
    }

    watchId = navigator.geolocation.watchPosition(
      async (pos) => {
        console.log("Real GPS position:", pos.coords.latitude, pos.coords.longitude);
        await handlePosition(pos, institutionId, routeId);
      },
      (err) => {
        console.error("Geolocation error:", err);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
    );
  }
}

async function tryResumeActiveTrip() {
  const institutionId = getCurrentInstitutionId();
  const routeId = getCurrentRouteId();

  const currentTripSnap = await getDoc(doc(db, "currentTrip", routeId));
  if (!currentTripSnap.exists()) return false;

  const currentTripData = currentTripSnap.data();
  if (currentTripData.status !== "in_progress" || !currentTripData.tripId) {
    return false;
  }

  const tripSnap = await getDoc(doc(db, "trips", currentTripData.tripId));
  if (!tripSnap.exists() || tripSnap.data().status !== "in_progress") {
    return false;
  }
  const tripData = tripSnap.data();
  const direction = tripData.direction || "from_school";

  activeTripId = currentTripData.tripId;
  currentStopIndex = Number(tripData.currentStopIndex) || 0;
  usingSimulation = !!tripData.useSimulation;
  directionSelect.value = direction;
  simulationCheckbox.checked = usingSimulation;

  await loadStops(institutionId, routeId, direction);
  renderStopProgress();

  statusText.textContent = `Status: resumed in progress (${direction === "from_school" ? "From School" : "To School"}) - ${usingSimulation ? "Simulation" : "Live GPS"}`;
  startBtn.disabled = true;
  endBtn.disabled = false;

  beginTracking(institutionId, routeId);
  return true;
}

async function handlePosition(pos, institutionId, routeId) {
  const { latitude, longitude } = pos.coords;

  console.log("Handling position:", latitude, longitude);

  await setDoc(doc(db, "busLocation", routeId), {
    institutionId,
    routeId,
    tripId: activeTripId,
    lat: latitude,
    lng: longitude,
    lastUpdateTime: Timestamp.now(),
  });

  // naive stop detection
  if (currentStopIndex < stops.length) {
    const nextStop = stops[currentStopIndex];
    const dist = distanceMeters(
      latitude,
      longitude,
      nextStop.latitude,
      nextStop.longitude
    );
    console.log("Distance to next stop", currentStopIndex, ":", dist, "meters");
    distanceTextEl.textContent = `Distance to next stop (${nextStop.sequence} – ${nextStop.name}): ${Math.round(dist)} m`;

    const threshold = 80; // meters
    if (dist < threshold) {
      console.log("Stop passed:", currentStopIndex);
      currentStopIndex += 1;
      await updateDoc(doc(db, "trips", activeTripId), {
        currentStopIndex,
      });

      renderStopProgress();

      if (currentStopIndex >= stops.length) {
        await completeTrip(routeId);
      }
    }
  }
}

async function completeTrip(routeId) {
  if (!activeTripId) return;

  releaseWakeLock();

  if (watchId !== null) {
    if (usingSimulation) {
      clearInterval(watchId);
    } else {
      navigator.geolocation.clearWatch(watchId);
    }
    watchId = null;
  }

  await updateDoc(doc(db, "trips", activeTripId), {
    status: "completed",
    endTime: Timestamp.now(),
    currentStopIndex,
  });

  await setDoc(
    doc(db, "currentTrip", routeId),
    {
      status: "completed",
      endTime: Timestamp.now(),
    },
    { merge: true }
  );

  statusText.textContent = "Status: completed";
  distanceTextEl.textContent = "All stops completed.";
  startBtn.disabled = false;
  endBtn.disabled = true;
}

async function endTrip() {
  const user = requireAuth();
  await ensureUserRole(user.uid, "driver");

  if (!activeTripId) return;

  const routeId = getCurrentRouteId();
  await completeTrip(routeId);
}

const provider = new GoogleAuthProvider();

signInBtn.addEventListener("click", async () => {
  console.log("Sign in button clicked");
  try {
    statusText.textContent = "Signing in...";
    console.log("Calling signInWithPopup");
    await signInWithPopup(auth, provider);
    console.log("Sign in successful");
  } catch (error) {
    console.error("Sign-in failed", error);
    statusText.textContent = "Sign-in failed.";
    alert(`Sign-in error: ${error.message}`);
  }
});

signOutBtn.addEventListener("click", async () => {
  try {
    await signOut(auth);
    setUiSignedOut();
  } catch (error) {
    console.error("Sign-out failed", error);
    alert(`Sign-out error: ${error.message}`);
  }
});

onAuthStateChanged(auth, async (user) => {
  if (user) {
    await ensureUserRole(user.uid, "driver");
    setUiForSignedIn(user);
    const resumed = await tryResumeActiveTrip();
    if (!resumed) {
      statusText.textContent = "Status: ready (driver)";
    }
  } else {
    setUiSignedOut();
  }
});

startBtn.addEventListener("click", startTrip);
endBtn.addEventListener("click", endTrip);
setUiSignedOut();
