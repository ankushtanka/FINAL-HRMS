{{- define "hrms.name" -}}{{ .Chart.Name }}{{- end -}}
{{- define "hrms.labels" -}}
app.kubernetes.io/name: {{ include "hrms.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}
{{- define "hrms.selector" -}}
app.kubernetes.io/name: {{ include "hrms.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}
