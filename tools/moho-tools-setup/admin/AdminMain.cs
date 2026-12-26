// Popai Admin: your licence keys for Popai Moho Tools (make, change, cancel, free, delete)
// and the list of people who have installed. Needs the internet and your admin password.
using System;
using System.Windows.Forms;

namespace PopaiMohoTools
{
    static class AdminProgram
    {
        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            string password = Prompt.AdminPassword(null, false);
            if (password == null) return;
            Application.Run(new AdminWindow(password));
        }
    }
}
