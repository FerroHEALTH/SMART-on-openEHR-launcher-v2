- An EHR launch with "Open the app in the simulated EHR frame" opens `/ehr`, a
  simulated EHR that says it is a sandbox, shows the patient banner (name, sex,
  age, birth date and `ehr_id` from the synthetic fixture), the practitioner,
  the episode and any simulated error, and loads your app in a sandboxed
  iframe with "Open the app in a new tab" as a fallback. A new launch option,
  "Show the patient banner in the EHR frame", decides both whether the frame
  shows the banner and the `need_patient_banner` value of the token response.
  The frame page frames only your app's origin and the launcher's own
  authorize steps, and refuses an app URL that is not a launch of this
  launcher.
