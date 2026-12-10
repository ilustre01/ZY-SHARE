#define AppName "ZY SHARE PRIVATE MEDIA SERVER"
#define AppVersion "1.0.2"
#define AppPublisher "ZY INTERTECHNOLOGY"

[Setup]
AppId={{9F42C1CE-6AB5-4BD7-9B6C-A2917F2B55B7}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL=https://github.com/ilustre01/ZY-SHARE
DefaultDirName={autopf}\ZY SHARE
DefaultGroupName=ZY SHARE
DisableProgramGroupPage=yes
OutputDir=..\dist\installer
OutputBaseFilename=ZY-SHARE-Setup-{#AppVersion}-Windows-x64
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\build\installer-assets\zy-share.ico
WizardImageFile=..\build\installer-assets\zy-share-wizard.png
WizardSmallImageFile=..\build\installer-assets\zy-share-icon.png
WizardImageBackColor=clBlack
WizardSmallImageBackColor=clBlack
UninstallDisplayIcon={app}\zy-share.ico
PrivilegesRequired=admin
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64
CloseApplications=yes
RestartApplications=no
VersionInfoVersion=1.0.2.0
VersionInfoCompany={#AppPublisher}
VersionInfoDescription=Instalador de ZY SHARE PRIVATE MEDIA SERVER
VersionInfoProductName=ZY SHARE PRIVATE MEDIA SERVER

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Types]
Name: "standard"; Description: "Instalación estándar"

[Components]
Name: "core"; Description: "Servidor ZY SHARE"; Types: standard; Flags: fixed

[Tasks]
Name: "mode_desktop"; Description: "Aplicación normal: iniciar automáticamente al iniciar sesión en Windows"; GroupDescription: "Modo de ejecución:"; Flags: exclusive checkedonce
Name: "mode_service"; Description: "Servicio de Windows: iniciar automáticamente al arrancar el equipo"; GroupDescription: "Modo de ejecución:"; Flags: exclusive
Name: "firewall"; Description: "Permitir conexiones desde dispositivos de redes privadas (TCP 8787 y UDP 39876)"; GroupDescription: "Red local:"; Flags: checkedonce
Name: "desktopicon"; Description: "Crear un acceso directo en el Escritorio"; GroupDescription: "Accesos directos:"; Flags: unchecked

[Files]
Source: "..\build\app\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\windows\*.ps1"; DestDir: "{app}\windows"; Flags: ignoreversion
Source: "..\windows\ZYShareService.xml.template"; DestDir: "{app}\service"; Flags: ignoreversion
Source: "..\build\service\ZYShareService.exe"; DestDir: "{app}\service"; Flags: ignoreversion
Source: "..\build\installer-assets\zy-share.ico"; DestDir: "{app}"; Flags: ignoreversion

[Dirs]
Name: "{commonappdata}\ZY SHARE"; Flags: uninsneveruninstall
Name: "{commonappdata}\ZY SHARE\data"; Flags: uninsneveruninstall
Name: "{commonappdata}\ZY SHARE\data\logs"; Flags: uninsneveruninstall
Name: "{commonappdata}\ZY SHARE\data\backups"; Flags: uninsneveruninstall
Name: "{commonappdata}\ZY SHARE\data\thumbnails"; Flags: uninsneveruninstall

[Icons]
Name: "{group}\ZY SHARE - Panel web"; Filename: "{sys}\cmd.exe"; IconFilename: "{app}\zy-share.ico"; Parameters: "/c start """" http://localhost:8787"
Name: "{group}\ZY SHARE - Control"; IconFilename: "{app}\zy-share.ico"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\windows\zy-share-tray.ps1"""; WorkingDir: "{app}"
Name: "{group}\Desinstalar ZY SHARE"; Filename: "{uninstallexe}"; IconFilename: "{app}\zy-share.ico"
Name: "{autodesktop}\ZY SHARE - Panel web"; Filename: "{sys}\cmd.exe"; IconFilename: "{app}\zy-share.ico"; Parameters: "/c start """" http://localhost:8787"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "ZY SHARE"; ValueData: """{sys}\WindowsPowerShell\v1.0\powershell.exe"" -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""{app}\windows\start-zy-share.ps1"""; Flags: uninsdeletevalue; Tasks: mode_desktop

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\windows\initialize-zy-share.ps1"" -ConfigDir ""{commonappdata}\ZY SHARE"" -DataDir ""{commonappdata}\ZY SHARE\data"" -MediaRoot ""{code:GetMediaRoot}"""; StatusMsg: "Preparando configuración segura y carpetas de datos..."; Flags: runhidden waituntilterminated
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\windows\configure-firewall.ps1"" -Port 8787"; StatusMsg: "Configurando acceso en redes privadas..."; Flags: runhidden waituntilterminated; Tasks: firewall
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\windows\remove-service.ps1"""; StatusMsg: "Cambiando al modo de aplicación normal..."; Flags: runhidden waituntilterminated; Tasks: mode_desktop
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -Command ""Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ZY SHARE' -ErrorAction SilentlyContinue"""; Flags: runhidden; Tasks: mode_service
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\windows\install-service.ps1"" -AppDir ""{app}"" -ConfigFile ""{commonappdata}\ZY SHARE\.env"" -DataDir ""{commonappdata}\ZY SHARE\data"""; StatusMsg: "Instalando servicio de Windows..."; Flags: runhidden waituntilterminated; Tasks: mode_service
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\windows\start-zy-share.ps1"""; Description: "Iniciar ZY SHARE"; Flags: postinstall nowait skipifsilent; Tasks: mode_desktop
Filename: "{sys}\cmd.exe"; Parameters: "/c start """" http://localhost:8787"; Description: "Abrir ZY SHARE en el navegador"; Flags: postinstall unchecked

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\windows\stop-zy-share.ps1"" -NoElevation"; Flags: runhidden waituntilterminated; RunOnceId: "StopZYShareBeforeUninstall"
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\windows\remove-service.ps1"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoveZYShareService"
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -Command ""Get-NetFirewallRule -DisplayName 'ZY SHARE Media Server (TCP 8787)','ZY SHARE LAN Discovery (UDP 39876)' -ErrorAction SilentlyContinue | Remove-NetFirewallRule"""; Flags: runhidden; RunOnceId: "RemoveZYShareFirewallRule"

[Code]
var
  MediaRootPage: TInputDirWizardPage;

procedure InitializeWizard;
begin
  WizardForm.Caption := 'ZY SHARE | Instalación';
  WizardForm.WelcomeLabel1.Caption := 'Bienvenido a ZY SHARE';
  WizardForm.WelcomeLabel2.Caption := 'Tu espacio multimedia privado, listo para tu red local.' + #13#10 + 'Configura el modo de inicio y la carpeta multimedia para comenzar.';
  WizardForm.FinishedHeadingLabel.Caption := 'ZY SHARE está listo';
  WizardForm.FinishedLabel.Caption := 'La instalación terminó correctamente.' + #13#10 + 'Abre el panel desde el acceso directo o visita http://localhost:8787.';

  MediaRootPage := CreateInputDirPage(wpSelectTasks,
    'Carpeta multimedia',
    'Selecciona la carpeta raíz que ZY SHARE podrá explorar.',
    'En modo Servicio debes elegir una carpeta. En modo Aplicación puedes dejarla vacía y agregar bibliotecas desde el panel después de instalar.',
    False, '');
  MediaRootPage.Add('Carpeta raíz multimedia:');
  MediaRootPage.Values[0] := '';
end;

function GetMediaRoot(Param: String): String;
begin
  Result := Trim(MediaRootPage.Values[0]);
end;


function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
  ServiceExe: String;
begin
  Result := '';
  ServiceExe := ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe');
  if FileExists(ExpandConstant('{app}\windows\stop-zy-share.ps1')) then
  begin
    Exec(ServiceExe,
      '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\windows\stop-zy-share.ps1') + '" -NoElevation',
      ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  SelectedPath: String;
begin
  Result := True;
  if CurPageID = MediaRootPage.ID then
  begin
    SelectedPath := Trim(MediaRootPage.Values[0]);
    if IsTaskSelected('mode_service') and (SelectedPath = '') then
    begin
      MsgBox('Para instalar el Servicio de Windows, selecciona la carpeta raíz de Multimedia para concederle acceso de lectura.', mbError, MB_OK);
      Result := False;
    end
    else if (SelectedPath <> '') and (not DirExists(SelectedPath)) then
    begin
      MsgBox('La carpeta multimedia seleccionada no existe. Elige una carpeta existente o deja el campo vacío.', mbError, MB_OK);
      Result := False;
    end;
  end;
end;
