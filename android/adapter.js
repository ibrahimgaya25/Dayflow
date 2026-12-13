// Runs inside DayFlow's script scope so the Android shell and website share the same task model.
function androidSync(){
  const jobs = [];
  const now = Date.now();
  for (const task of state.tasks){
    const at = taskReminderTime(task);
    if (at >= now - 60000) jobs.push({id:'task:' + task.id, at, kind:'task'});
  }
  for (const item of scheduledMorningSummaries(new Date(now))){
    const at = Date.parse(item.due);
    if (at > now) jobs.push({id:'summary:' + item.due, at, kind:'summary', count:item.count});
  }
  if (timer?.status === 'running' && timer.endAt > now){
    jobs.push({id:'timer:' + timer.startedAt, at:timer.endAt, kind:timer.kind});
  }
  jobs.sort((a,b) => a.at - b.at);
  AndroidDayFlow.saveSchedule(JSON.stringify(jobs.slice(0, 1000)));
}
function androidNotificationSettings(){
  const allowed = AndroidDayFlow.notificationsAllowed();
  const exact = AndroidDayFlow.exactAlarmsAllowed();
  const status = allowed ? 'Phone notifications are on.' : 'Allow Android notifications to get alerts while DayFlow is closed.';
  return '<div class="set-group" id="setNotifications"><h3>Notifications</h3><p class="note">' + status + '</p>' +
    '<button class="btn block" data-android="permission">' + (allowed ? 'Open Android notification settings' : 'Enable notifications') + '</button>' +
    (exact ? '' : '<p class="note">Android may delay reminders unless you allow precise timing.</p><button class="btn block" data-android="exact">Allow precise timing</button>') +
    (allowed ? '<button class="btn block" data-android="test">Send test reminder</button>' : '') +
    '<form id="morningForm"><label class="field"><span>Morning summary time</span><input name="morningTime" type="time" value="' + esc(state.prefs.morningTime) + '"></label>' +
    '<div class="sheet-actions"><button class="btn" type="submit">Save summary time</button><button class="btn" type="button" data-act="morning-off">Turn off summary</button></div></form></div>';
}
document.addEventListener('click', event => {
  const control = event.target.closest('[data-android]');
  if (!control) return;
  if (control.dataset.android === 'permission') AndroidDayFlow.requestNotifications();
  if (control.dataset.android === 'exact') AndroidDayFlow.requestExactAlarms();
  if (control.dataset.android === 'test'){
    AndroidDayFlow.queueTest();
    control.textContent = 'Test queued. Check your phone in 20 seconds.';
  }
});
window.dayflowAndroidRefresh = () => {
  androidSync();
  if ($('#setNotifications')) openSettings(true);
};
window.dayflowAndroidImport = text => {
  const input = $('#impText');
  if (input){ input.value = text; $('#impErr').hidden = true; }
};
