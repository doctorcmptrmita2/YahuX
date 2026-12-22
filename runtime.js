const path = require('node:path')
module.exports =
  __dirname === '/opt/yahux'
    ? __dirname
    : path.join(
        require('node:os').homedir(),
        '.local',
        'share',
        'yahux',
        'runtime',
      )
