// PM2 프로세스 설정 — pm2 start ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: 'breadturn-api',
      cwd: __dirname + '/server',
      script: 'src/index.js',
      instances: 1,            // SQLite 단일 writer → 1개 프로세스 (fork 모드)
      exec_mode: 'fork',
      autorestart: true,       // 죽으면 자동 재시작
      max_memory_restart: '300M',
      kill_timeout: 5000,      // SIGTERM 후 DB를 닫을 시간
      env: { NODE_ENV: 'production' }, // 나머지 값은 server/.env 에서 로드
      out_file: '/var/log/breadturn/out.log',
      error_file: '/var/log/breadturn/error.log',
      time: true,
    },
  ],
};
